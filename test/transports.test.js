import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createService } from '../src/domain/service.js';
import { makeHandlers, panelIssueKey } from '../src/transports.js';
import { makeDeps, validCreate } from './fakes.js';

function setup() {
  const { deps, state } = makeDeps();
  const service = createService(deps);
  return { ...makeHandlers(service), state, service };
}

test('panel derives issue from trusted context, ignoring browser payload', async () => {
  const { resolvers, state } = setup();
  const result = await resolvers.createDecisionPage(
    { ...validCreate, issueKey: 'HACK-999' },
    { accountId: 'user-1', extension: { issue: { key: 'ENG-123', id: '10001' } } },
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(state.calls.some(([n, key]) => n === 'getIssue' && key === 'ENG-123'));
  assert.ok(!state.calls.some(([n, key]) => n === 'getIssue' && key === 'HACK-999'));
});

test('panel without issue context fails cleanly', async () => {
  const { resolvers } = setup();
  const result = await resolvers.getPanelModel({}, {});
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'INVALID_INPUT');
  assert.equal(panelIssueKey({ extension: { issue: { key: 'ENG-1' } } }), 'ENG-1');
  assert.equal(panelIssueKey({}), null);
});

test('panel model combines issue, linked pages and spaces', async () => {
  const { resolvers } = setup();
  const result = await resolvers.getPanelModel(
    {},
    { extension: { issue: { key: 'ENG-123' } } },
  );
  assert.equal(result.ok, true);
  assert.equal(result.data.issue.issueKey, 'ENG-123');
  assert.deepEqual(result.data.linked.pages, []);
  assert.equal(result.data.spaces.spaces[0].id, '777');
});

test('macro status reads configured issue key live; invalid key is guidance', async () => {
  const { resolvers, state } = setup();
  const okResult = await resolvers.getMacroStatus({ issueKey: 'ENG-123' });
  assert.equal(okResult.data.status, 'In Progress');
  state.issue.fields.status = { id: '5', name: 'Done' };
  const refreshed = await resolvers.getMacroStatus({ issueKey: 'ENG-123' });
  assert.equal(refreshed.data.status, 'Done');
  const bad = await resolvers.getMacroStatus({ issueKey: 'nonsense' });
  assert.equal(bad.error.code, 'INVALID_INPUT');
  const missing = await resolvers.getMacroStatus({});
  assert.equal(missing.error.code, 'INVALID_INPUT');
});

test('Rovo/MCP action handlers share service validation and outcomes', async () => {
  const { actions } = setup();
  const bad = await actions.createDecisionPage({ ...validCreate, decision: '' }, {});
  assert.equal(bad.error.code, 'INVALID_INPUT');
  const created = await actions.createDecisionPage(validCreate, { accountId: 'user-9' });
  assert.equal(created.ok, true);
  const listed = await actions.listLinkedPages({ issueKey: 'ENG-123' });
  assert.equal(listed.data.pages.length, 1);
  const context = await actions.getIssueContext({ issueKey: 'ENG-123' });
  assert.equal(context.data.status, 'In Progress');
  const synced = await actions.syncDecisionPage({ issueKey: 'ENG-123', pageId: created.data.pageId });
  assert.equal(synced.data.outcome, 'unchanged');
});

test('action handlers do not trust accountId from payload', async () => {
  const { actions, state } = setup();
  const created = await actions.createDecisionPage(
    { ...validCreate, accountId: 'spoofed' },
    { accountId: 'real-user' },
  );
  assert.equal(created.ok, true);
  const link = [...state.store.values()].find((v) => v && v.pageId === created.data.pageId && v.schemaVersion);
  assert.equal(link.createdByAccountId, 'real-user');
});
