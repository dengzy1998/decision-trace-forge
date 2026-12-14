import { UpstreamError } from '../src/domain/errors.js';

export function makeIssue(overrides = {}) {
  return {
    id: '10001',
    key: 'ENG-123',
    self: 'https://example.atlassian.net/rest/api/3/issue/10001',
    fields: {
      summary: 'Upgrade the payments SDK',
      status: { id: '3', name: 'In Progress' },
      assignee: { displayName: 'Ada Lovelace' },
      priority: { name: 'High' },
      updated: '2026-12-15T00:00:00.000+0000',
      description: {
        type: 'doc',
        version: 1,
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'The vendor ends support in March.' }],
          },
        ],
      },
      ...(overrides.fields || {}),
    },
    ...Object.fromEntries(Object.entries(overrides).filter(([k]) => k !== 'fields')),
  };
}

export function makeDeps(overrides = {}) {
  const state = {
    issue: makeIssue(),
    pages: new Map(),
    store: new Map(),
    calls: [],
    nextPageId: 5001,
    failStoreSet: null, // predicate(key) -> bool
    jiraError: null,
    createError: null,
    updateErrors: [], // queue of errors for successive updatePage calls
    getPageError: null,
    spaces: [{ id: '777', key: 'ENG', name: 'Engineering' }],
  };
  Object.assign(state, overrides.state || {});

  const deps = {
    now: () => '2026-12-15T01:00:00.000Z',
    jira: {
      async getIssue(key) {
        state.calls.push(['getIssue', key]);
        if (state.jiraError) throw state.jiraError;
        if (key !== state.issue.key) throw new UpstreamError(404);
        return structuredClone(state.issue);
      },
    },
    confluence: {
      async listSpaces() {
        state.calls.push(['listSpaces']);
        return { results: state.spaces, nextCursor: null };
      },
      async createPage(payload) {
        state.calls.push(['createPage', payload]);
        if (state.createError) throw state.createError;
        const page = {
          id: String(state.nextPageId++),
          status: 'current',
          title: payload.title,
          spaceId: payload.spaceId,
          version: { number: 1 },
          body: { storage: { value: payload.body.value } },
          _links: { base: 'https://example.atlassian.net/wiki', webui: `/spaces/ENG/pages/${state.nextPageId - 1}` },
        };
        state.pages.set(page.id, structuredClone(page));
        return structuredClone(page);
      },
      async getPage(pageId) {
        state.calls.push(['getPage', pageId]);
        if (state.getPageError) throw state.getPageError;
        const page = state.pages.get(String(pageId));
        if (!page) throw new UpstreamError(404);
        return structuredClone(page);
      },
      async updatePage(pageId, payload) {
        state.calls.push(['updatePage', pageId, payload]);
        if (state.updateErrors.length) throw state.updateErrors.shift();
        const page = state.pages.get(String(pageId));
        if (!page) throw new UpstreamError(404);
        if (payload.version.number !== page.version.number + 1) {
          throw new UpstreamError(409);
        }
        page.title = payload.title;
        page.body.storage.value = payload.body.value;
        page.version.number = payload.version.number;
        return structuredClone(page);
      },
    },
    store: {
      async get(key) {
        return state.store.has(key) ? structuredClone(state.store.get(key)) : undefined;
      },
      async set(key, value) {
        if (state.failStoreSet && state.failStoreSet(key)) {
          throw new Error('kvs write failed');
        }
        state.store.set(key, structuredClone(value));
      },
      async queryPrefix(prefix) {
        const results = [...state.store.entries()]
          .filter(([k]) => k.startsWith(prefix))
          .map(([key, value]) => ({ key, value: structuredClone(value) }));
        return { results, nextCursor: null };
      },
    },
  };
  return { deps, state };
}

export const validCreate = {
  issueKey: 'ENG-123',
  spaceId: '777',
  decisionTitle: 'Decision: ENG-123 Upgrade the payments SDK',
  context: 'Vendor support ends in March.',
  options: 'Upgrade in place\nMigrate to the new SDK',
  decision: 'Migrate to the new SDK behind a flag.',
  consequences: 'Two weeks of migration work.',
  operationId: 'op-test-0001',
  confirmCopy: true,
};
