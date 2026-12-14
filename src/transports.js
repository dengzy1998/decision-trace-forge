// Thin transport adapters. Every surface (panel resolver, macro resolver,
// Rovo action, MCP tool) calls the same domain service, so validation and
// shared validation reduces transport-specific differences between them.

import { err, ErrorCodes } from './domain/errors.js';

/** Issue key from trusted resolver context — never from browser payload. */
export function panelIssueKey(context) {
  return (
    context?.extension?.issue?.key ||
    context?.issue?.key ||
    null
  );
}

export function makeHandlers(service) {
  // Rovo agent actions and MCP tools share these four handlers verbatim:
  // the manifest lists the same action keys in rovo:agent.actions and
  // rovo:mcp.tools. Payload inputs are explicit and authorized by the
  // service (asUser product calls); accountId comes from context only.
  const actions = {
    getIssueContext: (payload = {}, context = {}) =>
      service.getIssueContext({ issueKey: payload.issueKey, includeExcerpt: payload.includeExcerpt === true }),
    createDecisionPage: (payload = {}, context = {}) =>
      service.createDecisionPage(payload, { accountId: context.accountId }),
    listLinkedPages: (payload = {}) =>
      service.listLinkedPages({ issueKey: payload.issueKey, cursor: payload.cursor }),
    syncDecisionPage: (payload = {}) =>
      service.syncDecisionPage({
        issueKey: payload.issueKey,
        pageId: payload.pageId,
        // Preserve omission: undefined keeps the page's recorded policy.
        includeExcerpt: typeof payload.includeExcerpt === 'boolean'
          ? payload.includeExcerpt
          : undefined,
        confirmCopy: payload.confirmCopy === true,
      }),
  };

  const resolvers = {
    // Panel: the source issue is derived from trusted context. A
    // browser-supplied issueKey in the payload is ignored on purpose.
    getPanelModel: async (_payload = {}, context = {}) => {
      const issueKey = panelIssueKey(context);
      if (!issueKey) {
        return err(ErrorCodes.INVALID_INPUT, 'Open Decision Trace from a Jira issue to see its decision pages.');
      }
      const [contextResult, linkedResult, spacesResult] = await Promise.all([
        service.getIssueContext({ issueKey, includeExcerpt: true }),
        service.listLinkedPages({ issueKey }),
        service.getSpaceChoices({}),
      ]);
      if (!contextResult.ok) return contextResult;
      return {
        ok: true,
        data: {
          issue: contextResult.data,
          linked: linkedResult.ok ? linkedResult.data : { pages: [], error: linkedResult.error },
          spaces: spacesResult.ok ? spacesResult.data : { spaces: [], error: spacesResult.error },
        },
      };
    },
    createDecisionPage: (payload = {}, context = {}) => {
      const issueKey = panelIssueKey(context);
      if (!issueKey) return err(ErrorCodes.INVALID_INPUT, 'Open Decision Trace from a Jira issue first.');
      return service.createDecisionPage(
        { ...payload, issueKey },
        { accountId: context.accountId },
      );
    },
    syncDecisionPage: (payload = {}, context = {}) => {
      const issueKey = panelIssueKey(context);
      if (!issueKey) return err(ErrorCodes.INVALID_INPUT, 'Open Decision Trace from a Jira issue first.');
      return service.syncDecisionPage({ ...payload, issueKey });
    },
    recoverCreatedPageLink: (payload = {}, context = {}) => {
      const issueKey = panelIssueKey(context);
      if (!issueKey) return err(ErrorCodes.INVALID_INPUT, 'Open Decision Trace from a Jira issue first.');
      return service.recoverCreatedPageLink(
        { ...payload, issueKey },
        { accountId: context.accountId },
      );
    },
    getSpaceChoices: (payload = {}) => service.getSpaceChoices({ cursor: payload.cursor }),
    // Macro: issue key comes from macro configuration, fetched on render
    // and on Refresh. No stored link is needed, so the macro works even
    // though Forge storage is installation-scoped.
    getMacroStatus: (payload = {}) =>
      service.getIssueContext({ issueKey: payload.issueKey, includeExcerpt: false }),
  };

  return { actions, resolvers };
}
