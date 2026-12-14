// Forge wiring: product APIs as the invoking user + @forge/kvs storage.
// Kept separate from the domain service so tests inject fakes instead.

import api, { route } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import { UpstreamError } from './domain/errors.js';

async function readJson(response, { ambiguousOnNetworkError = false } = {}) {
  if (!response.ok) {
    throw new UpstreamError(response.status, `Atlassian API returned ${response.status}`);
  }
  return response.json();
}

async function call(fn, { ambiguous = false } = {}) {
  try {
    return await readJson(await fn());
  } catch (e) {
    if (e instanceof UpstreamError) throw e;
    // Network-level failure: for writes the request may still have landed.
    throw new UpstreamError(0, 'Network error calling Atlassian API', { ambiguous });
  }
}

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

export function forgeDeps() {
  return {
    jira: {
      getIssue: (issueKey) =>
        call(() =>
          api.asUser().requestJira(
            route`/rest/api/3/issue/${issueKey}?fields=summary,status,assignee,priority,description,security,updated`,
            { headers: { Accept: 'application/json' } },
          ),
        ),
    },
    confluence: {
      listSpaces: async (cursor) => {
        const path = cursor
          ? route`/wiki/api/v2/spaces?limit=50&cursor=${cursor}`
          : route`/wiki/api/v2/spaces?limit=50`;
        const data = await call(() =>
          api.asUser().requestConfluence(path, { headers: { Accept: 'application/json' } }),
        );
        // _links.next is a path carrying the opaque cursor; extract it.
        let nextCursor = null;
        if (data._links?.next) {
          try {
            nextCursor = new URL(data._links.next, 'https://placeholder.invalid')
              .searchParams.get('cursor');
          } catch { nextCursor = null; }
        }
        return { results: data.results || [], nextCursor };
      },
      createPage: (payload) =>
        call(
          () =>
            api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
              method: 'POST',
              headers: JSON_HEADERS,
              body: JSON.stringify(payload),
            }),
          { ambiguous: true },
        ),
      getPage: (pageId) =>
        call(() =>
          api.asUser().requestConfluence(
            route`/wiki/api/v2/pages/${pageId}?body-format=storage`,
            { headers: { Accept: 'application/json' } },
          ),
        ),
      updatePage: (pageId, payload) =>
        call(() =>
          api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, {
            method: 'PUT',
            headers: JSON_HEADERS,
            body: JSON.stringify(payload),
          }),
        ),
    },
    store: {
      get: (key) => kvs.get(key),
      set: (key, value) => kvs.set(key, value),
      queryPrefix: async (prefix, cursor) => {
        let query = kvs
          .query()
          .where('key', WhereConditions.beginsWith(prefix))
          .limit(25);
        if (cursor) query = query.cursor(cursor);
        const { results, nextCursor } = await query.getMany();
        return { results, nextCursor: nextCursor || null };
      },
    },
  };
}
