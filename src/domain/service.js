// Shared domain service. The Jira panel, Rovo agent actions, MCP tools and
// Confluence macro are all thin transports over this layer, so permission
// checks and sync semantics are shared across surfaces.
//
// Dependencies are injected so the whole service runs offline in tests:
//   deps.jira.getIssue(issueKey)            -> raw Jira issue JSON
//   deps.confluence.listSpaces(cursor)      -> {results, nextCursor}
//   deps.confluence.createPage(payload)     -> raw Confluence page JSON
//   deps.confluence.getPage(pageId)         -> raw page JSON (storage body)
//   deps.confluence.updatePage(pageId, payload) -> raw page JSON
//   deps.store.get(key) / set(key, value)
//   deps.store.queryPrefix(prefix, cursor)  -> {results:[{key,value}], nextCursor}
// Adapters throw UpstreamError (with .status / .ambiguous) on failure.
// All product calls are made as the invoking user (api.asUser()), so the
// platform enforces that user's Jira/Confluence permissions on every call.

import { adfToPlainText, excerpt } from './adf.js';
import { err, ok, mapUpstream, ErrorCodes } from './errors.js';
import { buildDecisionPageBody, hashText, locateManagedSection, sourceHash, syncPageBody } from './page.js';
import {
  validateCreateInput,
  validateIssueKeyInput,
  validateSyncInput,
} from './validation.js';

export const linkKey = (issueId, pageId) => `v1:issue:${issueId}:link:${pageId}`;
export const linkPrefix = (issueId) => `v1:issue:${issueId}:link:`;
export const operationKey = (operationId) => `v1:operation:${operationId}`;

function browseUrl(issue) {
  // issue.self looks like https://site.atlassian.net/rest/api/3/issue/10001
  try {
    const url = new URL(issue.self);
    return `${url.origin}/browse/${encodeURIComponent(issue.key)}`;
  } catch {
    return null;
  }
}

export function normalizeIssue(issue, { includeExcerpt = false, fetchedAt } = {}) {
  const fields = issue.fields || {};
  const description = adfToPlainText(fields.description);
  return {
    issueId: String(issue.id),
    issueKey: issue.key,
    summary: fields.summary || '',
    status: fields.status?.name || 'Unknown',
    statusId: fields.status?.id ? String(fields.status.id) : '',
    assignee: fields.assignee?.displayName || null,
    priority: fields.priority?.name || null,
    descriptionExcerpt: includeExcerpt ? excerpt(description) : '',
    hasSecurityLevel: Boolean(fields.security),
    sourceUrl: browseUrl(issue),
    issueUpdatedAt: fields.updated || null,
    fetchedAt,
  };
}

function pageUrl(page) {
  const webui = page?._links?.webui;
  const base = page?._links?.base;
  if (webui && /^https:\/\//.test(webui)) return webui;
  if (webui && base) return `${String(base).replace(/\/$/, '')}${webui}`;
  // Create-page responses are not guaranteed to carry _links.webui;
  // callers fall back to fetching the page, and the ID stays authoritative.
  return null;
}

function pageBody(page) {
  return page?.body?.storage?.value ?? page?.body?.value ?? '';
}

export function createService(deps) {
  const now = deps.now || (() => new Date().toISOString());

  async function fetchIssue(issueKey, opts) {
    try {
      const raw = await deps.jira.getIssue(issueKey);
      return { ctx: normalizeIssue(raw, { ...opts, fetchedAt: now() }) };
    } catch (e) {
      return { result: mapUpstream(e, 'source') };
    }
  }

  async function getIssueContext(input = {}) {
    const { value, result } = validateIssueKeyInput(input);
    if (result) return result;
    const fetched = await fetchIssue(value.issueKey, { includeExcerpt: input.includeExcerpt === true });
    if (fetched.result) return fetched.result;
    const { hasSecurityLevel, ...ctx } = fetched.ctx;
    return ok({ ...ctx, sourceHash: sourceHash(fetched.ctx) });
  }

  async function getSpaceChoices(input = {}) {
    try {
      const page = await deps.confluence.listSpaces(input.cursor || null);
      return ok({
        spaces: (page.results || []).map((s) => ({
          id: String(s.id),
          key: s.key || '',
          name: s.name || s.key || String(s.id),
        })),
        nextCursor: page.nextCursor || null,
      });
    } catch (e) {
      const mapped = mapUpstream(e, 'destination');
      if (mapped.error.code === ErrorCodes.DESTINATION_UNAVAILABLE) {
        return err(
          ErrorCodes.CROSS_PRODUCT_UNAVAILABLE,
          'Confluence spaces are unavailable. Check the app is installed in Confluence on this site.',
        );
      }
      return mapped;
    }
  }

  async function saveLink(ctx, page, spaceId, accountId, hash, syncedAt, includeExcerpt = false) {
    const record = {
      schemaVersion: 1,
      issueId: ctx.issueId,
      issueKeyAtCreation: ctx.issueKey,
      pageId: String(page.id),
      spaceId: String(spaceId),
      createdAt: syncedAt,
      createdByAccountId: accountId || null,
      lastSyncedAt: syncedAt,
      lastSyncedSourceHash: hash,
      lastSyncedStatusId: ctx.statusId,
      lastKnownPageVersion: page.version?.number ?? 1,
      includeExcerpt,
    };
    await deps.store.set(linkKey(ctx.issueId, record.pageId), record);
    return record;
  }

  function requestFingerprint(value) {
    return hashText(JSON.stringify([
      value.issueKey, value.spaceId, value.decisionTitle, value.context,
      value.options, value.decision, value.consequences, value.includeExcerpt,
    ]));
  }

  async function createDecisionPage(input = {}, actor = {}) {
    const { value, result } = validateCreateInput(input);
    if (result) return result;
    const fingerprint = requestFingerprint(value);

    // Idempotency receipt, bound to the actor and the exact request.
    // Note: Forge KVS offers no conditional write we can rely on, so two
    // truly simultaneous creates with the same operationId can still race;
    // the pending receipt written before creating narrows that window and
    // makes every sequential retry safe. Calls without an operationId have
    // no idempotency guarantee.
    if (value.operationId) {
      let receipt;
      try {
        receipt = await deps.store.get(operationKey(value.operationId));
      } catch {
        return err(ErrorCodes.UPSTREAM_UNAVAILABLE, 'Storage is temporarily unavailable. Try again shortly.');
      }
      // A 'failed' receipt is a definite no-page outcome, so an edited
      // retry with the same operation ID is a new attempt, not a mismatch.
      // Pending/uncertain/succeeded receipts stay bound to the exact request.
      if (receipt && receipt.status !== 'failed' && receipt.fingerprint && receipt.fingerprint !== fingerprint) {
        return err(
          ErrorCodes.INVALID_INPUT,
          'This operation ID was already used for a different create request. Use a new operation ID.',
          false,
        );
      }
      if (receipt?.actorId && actor.accountId && receipt.actorId !== actor.accountId) {
        return err(
          ErrorCodes.INVALID_INPUT,
          'This operation ID belongs to a different user. Use a new operation ID.',
          false,
        );
      }
      if (receipt?.status === 'succeeded') {
        // Never replay stored titles/URLs without rechecking that the
        // current user can still see the issue and the page.
        const recheck = await fetchIssue(value.issueKey, {});
        if (recheck.result) return recheck.result;
        let page;
        try {
          page = await deps.confluence.getPage(receipt.pageId);
        } catch (e) {
          return mapUpstream(e, 'destination');
        }
        return ok({
          pageId: receipt.pageId,
          title: page.title || receipt.title,
          url: pageUrl(page) || receipt.url,
          version: page.version?.number ?? receipt.version,
          linkState: receipt.linkState || 'saved',
          duplicate: true,
          ...(receipt.linkState === 'pending'
            ? {
                warning: {
                  code: ErrorCodes.PAGE_CREATED_LINK_PENDING,
                  message: 'Page created, but the link could not be saved. Use recover in the Jira panel to repair it.',
                },
              }
            : {}),
        });
      }
      if (receipt?.status === 'pending' || receipt?.status === 'uncertain') {
        return err(
          ErrorCodes.CREATE_OUTCOME_UNKNOWN,
          'A previous create with this operation ID may already have created a page. Check Confluence before creating another.',
          false,
        );
      }
    }

    const fetched = await fetchIssue(value.issueKey, { includeExcerpt: value.includeExcerpt });
    if (fetched.result) return fetched.result;
    const ctx = fetched.ctx;
    if (ctx.hasSecurityLevel) {
      return err(
        ErrorCodes.ISSUE_SECURITY_RESTRICTED,
        'This issue has a security level, so its details cannot be copied into Confluence.',
        false,
      );
    }

    const syncedAt = now();
    const hash = sourceHash(ctx);
    if (value.operationId) {
      try {
        await deps.store.set(operationKey(value.operationId), {
          status: 'pending', issueKey: value.issueKey, startedAt: syncedAt,
          fingerprint, actorId: actor.accountId || null,
        });
      } catch {
        return err(ErrorCodes.UPSTREAM_UNAVAILABLE, 'Storage is temporarily unavailable. No page was created.');
      }
    }

    let page;
    try {
      page = await deps.confluence.createPage({
        spaceId: value.spaceId,
        status: 'current',
        title: value.decisionTitle,
        body: {
          representation: 'storage',
          value: buildDecisionPageBody({ ctx, input: value, syncedAtIso: syncedAt }),
        },
      });
    } catch (e) {
      if (e?.ambiguous || (typeof e?.status === 'number' && e.status >= 500)) {
        if (value.operationId) {
          await deps.store.set(operationKey(value.operationId), {
            status: 'uncertain', issueKey: value.issueKey, startedAt: syncedAt,
            fingerprint, actorId: actor.accountId || null,
          }).catch(() => {});
        }
        return err(
          ErrorCodes.CREATE_OUTCOME_UNKNOWN,
          'The create request may have succeeded. Check the Confluence space before retrying, to avoid a duplicate page.',
          false,
        );
      }
      if (value.operationId) {
        await deps.store.set(operationKey(value.operationId), {
          status: 'failed', issueKey: value.issueKey, startedAt: syncedAt,
          fingerprint, actorId: actor.accountId || null,
        }).catch(() => {});
      }
      if (e?.status === 403 || e?.status === 404) {
        return err(
          ErrorCodes.SPACE_NOT_WRITABLE,
          'You cannot create pages in the selected Confluence space. Choose another space.',
          false,
        );
      }
      return mapUpstream(e, 'destination');
    }

    let url = pageUrl(page);
    if (!url) {
      try {
        url = pageUrl(await deps.confluence.getPage(String(page.id)));
      } catch { /* ID remains authoritative; URL is best-effort */ }
    }

    let linkState = 'saved';
    try {
      await saveLink(ctx, page, value.spaceId, actor.accountId, hash, syncedAt, value.includeExcerpt);
    } catch {
      linkState = 'pending';
    }
    if (value.operationId) {
      await deps.store.set(operationKey(value.operationId), {
        status: 'succeeded',
        pageId: String(page.id),
        title: page.title || value.decisionTitle,
        url,
        version: page.version?.number ?? 1,
        linkState,
        fingerprint,
        actorId: actor.accountId || null,
      }).catch(() => {});
    }
    return ok({
      pageId: String(page.id),
      title: page.title || value.decisionTitle,
      url,
      version: page.version?.number ?? 1,
      linkState,
      ...(linkState === 'pending'
        ? {
            warning: {
              code: ErrorCodes.PAGE_CREATED_LINK_PENDING,
              message: 'Page created, but the link could not be saved. Use recover in the Jira panel to repair it.',
            },
          }
        : {}),
    });
  }

  /** Repair a failed link write for a page we know belongs to this issue. */
  async function recoverCreatedPageLink(input = {}, actor = {}) {
    const { value, result } = validateSyncInput(input);
    if (result) return result;
    const fetched = await fetchIssue(value.issueKey, {});
    if (fetched.result) return fetched.result;
    const ctx = fetched.ctx;
    let page;
    try {
      page = await deps.confluence.getPage(value.pageId);
    } catch (e) {
      return mapUpstream(e, 'destination');
    }
    const located = locateManagedSection(pageBody(page));
    // Recovery requires positive proof of ownership: a managed section
    // whose recorded issue ID matches. Missing identity is not a match.
    if (located.error || String(located.issueId) !== ctx.issueId) {
      return err(
        ErrorCodes.MANAGED_SECTION_CHANGED,
        'That page does not carry a Decision Trace section for this issue, so it was not linked.',
        false,
      );
    }
    let existing = null;
    try {
      existing = await deps.store.get(linkKey(ctx.issueId, value.pageId));
    } catch { /* treated as no existing link */ }
    // Restore association only. Freshness is unknown (the page table may
    // predate later Jira changes), so the next sync must not skip writing;
    // existing creation metadata is preserved.
    const record = existing
      ? { ...existing, lastSyncedSourceHash: null }
      : {
          schemaVersion: 1,
          issueId: ctx.issueId,
          issueKeyAtCreation: ctx.issueKey,
          pageId: value.pageId,
          spaceId: page.spaceId ? String(page.spaceId) : '',
          createdAt: now(),
          createdByAccountId: actor.accountId || null,
          lastSyncedAt: null,
          lastSyncedSourceHash: null,
          lastSyncedStatusId: '',
          lastKnownPageVersion: page.version?.number ?? null,
          includeExcerpt: pageBody(page).includes('Description excerpt'),
        };
    try {
      await deps.store.set(linkKey(ctx.issueId, value.pageId), record);
    } catch {
      return err(ErrorCodes.UPSTREAM_UNAVAILABLE, 'Storage is temporarily unavailable. Try recovering again.');
    }
    if (input.operationId) {
      // Reconcile a stuck pending/uncertain receipt with the verified page.
      try {
        const receipt = await deps.store.get(operationKey(input.operationId));
        if (receipt && receipt.status !== 'succeeded') {
          await deps.store.set(operationKey(input.operationId), {
            ...receipt,
            status: 'succeeded',
            pageId: value.pageId,
            title: page.title,
            url: pageUrl(page),
            version: page.version?.number ?? null,
            linkState: 'saved',
          });
        }
      } catch { /* link is repaired; receipt repair is best-effort */ }
    }
    return ok({ pageId: String(page.id), title: page.title, url: pageUrl(page), linkState: 'saved' });
  }

  async function listLinkedPages(input = {}) {
    const { value, result } = validateIssueKeyInput(input);
    if (result) return result;
    const fetched = await fetchIssue(value.issueKey, { includeExcerpt: true });
    if (fetched.result) return fetched.result;
    const ctx = fetched.ctx;
    let query;
    try {
      query = await deps.store.queryPrefix(linkPrefix(ctx.issueId), input.cursor || null);
    } catch {
      return err(ErrorCodes.UPSTREAM_UNAVAILABLE, 'Storage is temporarily unavailable. Try again shortly.');
    }
    const pages = [];
    let transientFailures = 0;
    for (const { value: link } of query.results || []) {
      if (!link?.pageId) continue;
      try {
        // Re-check visibility as the current user before disclosing anything.
        const page = await deps.confluence.getPage(String(link.pageId));
        const projected = link.includeExcerpt
          ? ctx
          : { ...ctx, descriptionExcerpt: '' };
        pages.push({
          pageId: String(link.pageId),
          accessible: true,
          title: page.title,
          url: pageUrl(page),
          version: page.version?.number ?? null,
          lastSyncedAt: link.lastSyncedAt,
          sourceChanged: link.lastSyncedSourceHash !== sourceHash(projected),
        });
      } catch (e) {
        // Disclose neither the page ID nor the association for pages the
        // user cannot see; transient failures are reported as such.
        if (e?.status === 403 || e?.status === 404) {
          pages.push({ accessible: false });
        } else {
          transientFailures += 1;
          pages.push({ accessible: false, transient: true });
        }
      }
    }
    return ok({
      issueKey: ctx.issueKey,
      pages,
      nextCursor: query.nextCursor || null,
      ...(transientFailures
        ? { warning: `${transientFailures} linked page(s) could not be checked due to a temporary error.` }
        : {}),
    });
  }

  async function syncDecisionPage(input = {}) {
    const { value, result } = validateSyncInput(input);
    if (result) return result;
    const fetched = await fetchIssue(value.issueKey, { includeExcerpt: true });
    if (fetched.result) return fetched.result;
    const rawCtx = fetched.ctx;
    if (rawCtx.hasSecurityLevel) {
      // Same guard as creation: an issue that gained a security level must
      // not keep copying details into a broader Confluence audience. (This
      // does not remove information copied before the level was added.)
      return err(
        ErrorCodes.ISSUE_SECURITY_RESTRICTED,
        'This issue now has a security level, so Decision Trace will not copy its details into Confluence.',
        false,
      );
    }

    let link = null;
    let linkReadFailed = false;
    try {
      link = await deps.store.get(linkKey(rawCtx.issueId, value.pageId));
    } catch {
      linkReadFailed = true;
    }
    // Excerpt policy: explicit input wins; omission preserves the policy
    // recorded for this page instead of silently deleting the excerpt row.
    const includeExcerpt = typeof input.includeExcerpt === 'boolean'
      ? input.includeExcerpt
      : Boolean(link?.includeExcerpt);
    // Confirmation is required only when *adding* an excerpt: refreshing an
    // excerpt the page already carries needs none, and omitting the input
    // preserves the recorded policy. With no link record there is no proof
    // an excerpt already exists, so explicit includeExcerpt needs confirm.
    if (includeExcerpt && !link?.includeExcerpt && input.confirmCopy !== true) {
      return err(
        ErrorCodes.INVALID_INPUT,
        'Adding a description excerpt copies more Jira content into Confluence. Confirm the copy (confirmCopy) to proceed.',
        false,
      );
    }
    const ctx = includeExcerpt ? rawCtx : { ...rawCtx, descriptionExcerpt: '' };
    const hash = sourceHash(ctx);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      let page;
      try {
        page = await deps.confluence.getPage(value.pageId);
      } catch (e) {
        return mapUpstream(e, 'destination');
      }
      const located = locateManagedSection(pageBody(page));
      const identityMatches = located.issueId !== null
        && String(located.issueId) === ctx.issueId;
      // Missing inline identity is only acceptable with independently
      // stored ownership evidence (a link record for this issue+page).
      const ownershipProven = identityMatches || (located.issueId === null && Boolean(link));
      if (located.error || !ownershipProven) {
        return err(
          ErrorCodes.MANAGED_SECTION_CHANGED,
          'Sync stopped: the Decision Trace section on this page is missing, duplicated, or belongs to another issue. Your page content was not changed.',
          false,
        );
      }
      if (
        attempt === 0 && link
        && link.lastSyncedSourceHash === hash
        && link.lastKnownPageVersion === (page.version?.number ?? null)
      ) {
        return ok({
          outcome: 'unchanged',
          pageId: value.pageId,
          status: ctx.status,
          version: page.version?.number ?? null,
          lastSyncedAt: link.lastSyncedAt,
        });
      }
      const syncedAt = now();
      const synced = syncPageBody(pageBody(page), ctx, syncedAt);
      if (synced.error) {
        return err(
          ErrorCodes.MANAGED_SECTION_CHANGED,
          'Sync stopped to preserve this page: its Decision Trace section could not be identified safely.',
          false,
        );
      }
      let updated;
      try {
        updated = await deps.confluence.updatePage(value.pageId, {
          id: value.pageId,
          status: page.status || 'current',
          title: page.title,
          body: { representation: 'storage', value: synced.body },
          version: {
            number: (page.version?.number ?? 1) + 1,
            message: `Decision Trace sync from ${ctx.issueKey}`,
          },
        });
      } catch (e) {
        if (e?.status === 409 && attempt === 0) continue; // refetch + recompute once
        return mapUpstream(e, 'destination');
      }
      let linkState = 'saved';
      try {
        const record = {
          ...(link || {
            schemaVersion: 1,
            issueId: ctx.issueId,
            issueKeyAtCreation: ctx.issueKey,
            pageId: value.pageId,
            spaceId: page.spaceId ? String(page.spaceId) : '',
            createdAt: syncedAt,
            createdByAccountId: null,
          }),
          lastSyncedAt: syncedAt,
          lastSyncedSourceHash: hash,
          lastSyncedStatusId: ctx.statusId,
          includeExcerpt,
          lastKnownPageVersion: updated.version?.number ?? (page.version?.number ?? 1) + 1,
        };
        await deps.store.set(linkKey(ctx.issueId, value.pageId), record);
      } catch {
        linkState = 'pending';
      }
      return ok({
        outcome: 'updated',
        pageId: value.pageId,
        title: updated.title || page.title,
        url: pageUrl(updated) || pageUrl(page),
        status: ctx.status,
        version: updated.version?.number ?? null,
        lastSyncedAt: syncedAt,
        linkState,
      });
    }
    return err(
      ErrorCodes.PAGE_VERSION_CONFLICT,
      'The page kept changing during sync. Try again to sync against the latest version.',
    );
  }

  return {
    getIssueContext,
    getSpaceChoices,
    createDecisionPage,
    recoverCreatedPageLink,
    listLinkedPages,
    syncDecisionPage,
  };
}
