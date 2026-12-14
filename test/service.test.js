import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createService, linkKey } from '../src/domain/service.js';
import { UpstreamError } from '../src/domain/errors.js';
import { makeDeps, makeIssue, validCreate } from './fakes.js';

async function createdPage() {
  const { deps, state } = makeDeps();
  const service = createService(deps);
  const result = await service.createDecisionPage(validCreate, { accountId: 'user-1' });
  assert.equal(result.ok, true, JSON.stringify(result));
  return { deps, state, service, result };
}

test('getIssueContext returns normalized context and hash', async () => {
  const { deps } = makeDeps();
  const result = await createService(deps).getIssueContext({ issueKey: 'eng-123' });
  assert.equal(result.ok, true);
  assert.equal(result.data.issueKey, 'ENG-123');
  assert.equal(result.data.status, 'In Progress');
  assert.equal(result.data.sourceUrl, 'https://example.atlassian.net/browse/ENG-123');
  assert.ok(result.data.sourceHash.length >= 8);
  assert.equal(result.data.descriptionExcerpt, ''); // opt-in only
});

test('getIssueContext excerpt is opt-in', async () => {
  const { deps } = makeDeps();
  const result = await createService(deps).getIssueContext({ issueKey: 'ENG-123', includeExcerpt: true });
  assert.equal(result.data.descriptionExcerpt, 'The vendor ends support in March.');
});

test('permission denial on issue is generic SOURCE_UNAVAILABLE', async () => {
  const { deps, state } = makeDeps();
  state.jiraError = new UpstreamError(403);
  const result = await createService(deps).getIssueContext({ issueKey: 'ENG-123' });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'SOURCE_UNAVAILABLE');
  assert.ok(!result.error.message.includes('Upgrade'));
});

test('401 maps to AUTH_REQUIRED and 429 to retryable RATE_LIMITED', async () => {
  const a = makeDeps(); a.state.jiraError = new UpstreamError(401);
  assert.equal((await createService(a.deps).getIssueContext({ issueKey: 'ENG-123' })).error.code, 'AUTH_REQUIRED');
  const b = makeDeps(); b.state.jiraError = new UpstreamError(429);
  const limited = await createService(b.deps).getIssueContext({ issueKey: 'ENG-123' });
  assert.equal(limited.error.code, 'RATE_LIMITED');
  assert.equal(limited.error.retryable, true);
});

test('create writes page + link record and returns URL', async () => {
  const { state, result } = await createdPage();
  assert.equal(result.data.linkState, 'saved');
  assert.match(result.data.url, /example\.atlassian\.net\/wiki\/spaces\/ENG\/pages\//);
  const link = state.store.get(linkKey('10001', result.data.pageId));
  assert.equal(link.issueKeyAtCreation, 'ENG-123');
  assert.equal(link.createdByAccountId, 'user-1');
  const createCall = state.calls.find(([name]) => name === 'createPage');
  assert.equal(createCall[1].body.representation, 'storage');
  assert.equal(createCall[1].spaceId, '777');
});

test('create is blocked for issues with a security level', async () => {
  const { deps, state } = makeDeps();
  state.issue = makeIssue({ fields: { security: { id: '1', name: 'Restricted' } } });
  const result = await createService(deps).createDecisionPage(validCreate);
  assert.equal(result.error.code, 'ISSUE_SECURITY_RESTRICTED');
  assert.ok(!state.calls.some(([n]) => n === 'createPage'));
});

test('duplicate operationId returns the same page without recreating', async () => {
  const { service, state, result } = await createdPage();
  const again = await service.createDecisionPage(validCreate);
  assert.equal(again.ok, true);
  assert.equal(again.data.duplicate, true);
  assert.equal(again.data.pageId, result.data.pageId);
  assert.equal(state.calls.filter(([n]) => n === 'createPage').length, 1);
});

test('pending receipt blocks a second create as outcome-unknown', async () => {
  const { deps, state } = makeDeps();
  state.store.set('v1:operation:op-test-0001', { status: 'pending' });
  const result = await createService(deps).createDecisionPage(validCreate);
  assert.equal(result.error.code, 'CREATE_OUTCOME_UNKNOWN');
  assert.ok(!state.calls.some(([n]) => n === 'createPage'));
});

test('ambiguous create failure records uncertain receipt', async () => {
  const { deps, state } = makeDeps();
  state.createError = new UpstreamError(0, 'timeout', { ambiguous: true });
  const result = await createService(deps).createDecisionPage(validCreate);
  assert.equal(result.error.code, 'CREATE_OUTCOME_UNKNOWN');
  assert.equal(state.store.get('v1:operation:op-test-0001').status, 'uncertain');
});

test('space permission denial maps to SPACE_NOT_WRITABLE and allows retry', async () => {
  const { deps, state } = makeDeps();
  state.createError = new UpstreamError(403);
  const service = createService(deps);
  const result = await service.createDecisionPage(validCreate);
  assert.equal(result.error.code, 'SPACE_NOT_WRITABLE');
  state.createError = null;
  const retry = await service.createDecisionPage(validCreate);
  assert.equal(retry.ok, true);
});

test('link-write failure returns recoverable pending state, recover repairs it', async () => {
  const { deps, state } = makeDeps();
  state.failStoreSet = (key) => key.includes(':link:');
  const service = createService(deps);
  const result = await service.createDecisionPage(validCreate);
  assert.equal(result.ok, true);
  assert.equal(result.data.linkState, 'pending');
  assert.equal(result.data.warning.code, 'PAGE_CREATED_LINK_PENDING');
  state.failStoreSet = null;
  const recovered = await service.recoverCreatedPageLink(
    { issueKey: 'ENG-123', pageId: result.data.pageId },
  );
  assert.equal(recovered.ok, true);
  assert.ok(state.store.has(linkKey('10001', result.data.pageId)));
});

test('recover refuses a page without a matching managed section', async () => {
  const { deps, state } = makeDeps();
  state.pages.set('9001', {
    id: '9001', title: 'Random page', spaceId: '777', version: { number: 3 },
    body: { storage: { value: '<p>hello</p>' } }, _links: {},
  });
  const result = await createService(deps).recoverCreatedPageLink({ issueKey: 'ENG-123', pageId: '9001' });
  assert.equal(result.error.code, 'MANAGED_SECTION_CHANGED');
});

test('listLinkedPages rechecks visibility and hides inaccessible titles', async () => {
  const { service, state, result } = await createdPage();
  state.store.set(linkKey('10001', '4242'), {
    pageId: '4242', lastSyncedAt: 't', lastSyncedSourceHash: 'x',
  });
  const list = await service.listLinkedPages({ issueKey: 'ENG-123' });
  assert.equal(list.ok, true);
  const visible = list.data.pages.find((p) => p.pageId === result.data.pageId);
  const hidden = list.data.pages.find((p) => !p.accessible);
  assert.equal(visible.accessible, true);
  assert.equal(visible.sourceChanged, false);
  // Neither the inaccessible page ID nor its association is disclosed.
  assert.deepEqual(hidden, { accessible: false });
});

test('listLinkedPages flags source changes after Jira status moves', async () => {
  const { service, state } = await createdPage();
  state.issue.fields.status = { id: '5', name: 'Done' };
  const list = await service.listLinkedPages({ issueKey: 'ENG-123' });
  assert.equal(list.data.pages[0].sourceChanged, true);
});

test('sync updates only managed context; human decision survives', async () => {
  const { service, state, result } = await createdPage();
  const page = state.pages.get(result.data.pageId);
  page.body.storage.value = page.body.storage.value.replace(
    'Migrate to the new SDK behind a flag.',
    'HUMAN EDIT: migrate in January, flag first.',
  );
  page.version.number = 7; // human save bumped the version
  state.issue.fields.status = { id: '5', name: 'Done' };
  const synced = await service.syncDecisionPage({ issueKey: 'ENG-123', pageId: result.data.pageId });
  assert.equal(synced.ok, true, JSON.stringify(synced));
  assert.equal(synced.data.outcome, 'updated');
  assert.equal(synced.data.version, 8);
  const body = state.pages.get(result.data.pageId).body.storage.value;
  assert.ok(body.includes('HUMAN EDIT: migrate in January, flag first.'));
  assert.ok(body.includes('<td>Done</td>'));
  const updateCall = state.calls.find(([n]) => n === 'updatePage');
  assert.equal(updateCall[2].version.number, 8);
  assert.equal(updateCall[2].body.representation, 'storage');
});

test('sync with unchanged source performs no page write', async () => {
  const { service, state, result } = await createdPage();
  const synced = await service.syncDecisionPage({ issueKey: 'ENG-123', pageId: result.data.pageId });
  assert.equal(synced.data.outcome, 'unchanged');
  assert.ok(!state.calls.some(([n]) => n === 'updatePage'));
});

test('sync retries once on version conflict against the latest body', async () => {
  const { service, state, result } = await createdPage();
  state.issue.fields.status = { id: '5', name: 'Done' };
  // Simulate a human save landing between our read and write: first PUT
  // conflicts and the stored page gains a human edit + version bump.
  const originalUpdate = state.updateErrors;
  originalUpdate.push(new UpstreamError(409));
  const page = state.pages.get(result.data.pageId);
  page.body.storage.value = page.body.storage.value.replace(
    'Two weeks of migration work.', 'HUMAN: actually three weeks.',
  );
  page.version.number += 1;
  const synced = await service.syncDecisionPage({ issueKey: 'ENG-123', pageId: result.data.pageId });
  assert.equal(synced.ok, true, JSON.stringify(synced));
  assert.equal(synced.data.outcome, 'updated');
  const body = state.pages.get(result.data.pageId).body.storage.value;
  assert.ok(body.includes('HUMAN: actually three weeks.'));
  assert.ok(body.includes('<td>Done</td>'));
});

test('sync gives up after a second version conflict', async () => {
  const { service, state, result } = await createdPage();
  state.issue.fields.status = { id: '5', name: 'Done' };
  state.updateErrors.push(new UpstreamError(409), new UpstreamError(409));
  const synced = await service.syncDecisionPage({ issueKey: 'ENG-123', pageId: result.data.pageId });
  assert.equal(synced.error.code, 'PAGE_VERSION_CONFLICT');
  assert.equal(synced.error.retryable, true);
});

test('sync stops when the managed section was removed', async () => {
  const { service, state, result } = await createdPage();
  const page = state.pages.get(result.data.pageId);
  page.body.storage.value = '<h2>Decision</h2><p>Keep me.</p>';
  state.issue.fields.status = { id: '5', name: 'Done' };
  // Force past the unchanged check by clearing the stored hash.
  const link = state.store.get(linkKey('10001', result.data.pageId));
  link.lastSyncedSourceHash = 'stale';
  const synced = await service.syncDecisionPage({ issueKey: 'ENG-123', pageId: result.data.pageId });
  assert.equal(synced.error.code, 'MANAGED_SECTION_CHANGED');
  assert.equal(state.pages.get(result.data.pageId).body.storage.value, '<h2>Decision</h2><p>Keep me.</p>');
  assert.ok(!state.calls.some(([n]) => n === 'updatePage'));
});

test('sync to an inaccessible page is generic DESTINATION_UNAVAILABLE', async () => {
  const { deps, state } = makeDeps();
  state.getPageError = new UpstreamError(403);
  const result = await createService(deps).syncDecisionPage({ issueKey: 'ENG-123', pageId: '5001' });
  assert.equal(result.error.code, 'DESTINATION_UNAVAILABLE');
});

test('getSpaceChoices maps spaces and cross-product failure', async () => {
  const { deps, state } = makeDeps();
  const service = createService(deps);
  const okResult = await service.getSpaceChoices({});
  assert.deepEqual(okResult.data.spaces, [{ id: '777', key: 'ENG', name: 'Engineering' }]);
  state.spaces = [];
  deps.confluence.listSpaces = async () => { throw new UpstreamError(404); };
  const bad = await service.getSpaceChoices({});
  assert.equal(bad.error.code, 'CROSS_PRODUCT_UNAVAILABLE');
});

test('invalid inputs are rejected before any product call', async () => {
  const { deps, state } = makeDeps();
  const service = createService(deps);
  assert.equal((await service.syncDecisionPage({ issueKey: 'ENG-123', pageId: 'abc' })).error.code, 'INVALID_INPUT');
  assert.equal((await service.createDecisionPage({ ...validCreate, decision: '' })).error.code, 'INVALID_INPUT');
  assert.equal(state.calls.length, 0);
});

test('sync is blocked after the issue gains a security level', async () => {
  const { service, state, result } = await createdPage();
  state.issue.fields.security = { id: '1', name: 'Restricted' };
  state.issue.fields.status = { id: '5', name: 'Done' };
  const synced = await service.syncDecisionPage({ issueKey: 'ENG-123', pageId: result.data.pageId });
  assert.equal(synced.error.code, 'ISSUE_SECURITY_RESTRICTED');
  assert.ok(!state.calls.some(([n]) => n === 'updatePage'));
});

test('create without confirmCopy is refused before any product call', async () => {
  const { deps, state } = makeDeps();
  const result = await createService(deps).createDecisionPage({ ...validCreate, confirmCopy: undefined });
  assert.equal(result.error.code, 'INVALID_INPUT');
  assert.equal(state.calls.length, 0);
});

test('receipt replay with different inputs or actor is refused', async () => {
  const { service } = await createdPage();
  const different = await service.createDecisionPage({ ...validCreate, decision: 'Another decision.' });
  assert.equal(different.error.code, 'INVALID_INPUT');
  const otherActor = await service.createDecisionPage(validCreate, { accountId: 'someone-else' });
  assert.equal(otherActor.error.code, 'INVALID_INPUT');
});

test('receipt replay rechecks page access', async () => {
  const { service, state } = await createdPage();
  state.getPageError = new UpstreamError(403);
  const replay = await service.createDecisionPage(validCreate, { accountId: 'user-1' });
  assert.equal(replay.error.code, 'DESTINATION_UNAVAILABLE');
});

test('recovery does not fabricate freshness; next sync still writes', async () => {
  const { deps, state } = makeDeps();
  state.failStoreSet = (key) => key.includes(':link:');
  const service = createService(deps);
  const created = await service.createDecisionPage(validCreate);
  state.failStoreSet = null;
  state.issue.fields.status = { id: '5', name: 'Done' };
  const recovered = await service.recoverCreatedPageLink(
    { issueKey: 'ENG-123', pageId: created.data.pageId, operationId: validCreate.operationId },
  );
  assert.equal(recovered.ok, true);
  const synced = await service.syncDecisionPage({ issueKey: 'ENG-123', pageId: created.data.pageId });
  assert.equal(synced.data.outcome, 'updated');
  assert.ok(state.pages.get(created.data.pageId).body.storage.value.includes('<td>Done</td>'));
});

test('excerpt policy: listing is stable and omitted sync input preserves excerpt', async () => {
  const { deps, state } = makeDeps();
  const service = createService(deps);
  const created = await service.createDecisionPage({ ...validCreate, includeExcerpt: true });
  assert.equal(created.ok, true);
  const list = await service.listLinkedPages({ issueKey: 'ENG-123' });
  assert.equal(list.data.pages[0].sourceChanged, false);
  state.issue.fields.status = { id: '5', name: 'Done' };
  const synced = await service.syncDecisionPage({ issueKey: 'ENG-123', pageId: created.data.pageId });
  assert.equal(synced.data.outcome, 'updated');
  const body = state.pages.get(created.data.pageId).body.storage.value;
  assert.ok(body.includes('Description excerpt'));
  assert.ok(body.includes('The vendor ends support in March.'));
});

test('human edit to managed table with unchanged Jira is refreshed, not skipped', async () => {
  const { service, state, result } = await createdPage();
  const page = state.pages.get(result.data.pageId);
  page.body.storage.value = page.body.storage.value.replace('<td>In Progress</td>', '<td>WRONG</td>');
  page.version.number += 1;
  const synced = await service.syncDecisionPage({ issueKey: 'ENG-123', pageId: result.data.pageId });
  assert.equal(synced.data.outcome, 'updated');
  assert.ok(state.pages.get(result.data.pageId).body.storage.value.includes('<td>In Progress</td>'));
});

test('sync excerpt: adding needs confirmCopy, refreshing existing does not', async () => {
  const { service, state, result } = await createdPage(); // created without excerpt
  const pageId = result.data.pageId;
  const refused = await service.syncDecisionPage({ issueKey: 'ENG-123', pageId, includeExcerpt: true });
  assert.equal(refused.error.code, 'INVALID_INPUT');
  assert.ok(!state.pages.get(pageId).body.storage.value.includes('Description excerpt'));
  const added = await service.syncDecisionPage({
    issueKey: 'ENG-123', pageId, includeExcerpt: true, confirmCopy: true,
  });
  assert.equal(added.ok, true, JSON.stringify(added));
  assert.ok(state.pages.get(pageId).body.storage.value.includes('Description excerpt'));
  state.issue.fields.status = { id: '5', name: 'Done' };
  const refreshed = await service.syncDecisionPage({ issueKey: 'ENG-123', pageId, includeExcerpt: true });
  assert.equal(refreshed.ok, true, JSON.stringify(refreshed));
  assert.equal(refreshed.data.outcome, 'updated');
});

test('edited retry after a definite create failure is allowed with same operationId', async () => {
  const { deps, state } = makeDeps();
  state.createError = new UpstreamError(403);
  const service = createService(deps);
  const failed = await service.createDecisionPage(validCreate, { accountId: 'user-1' });
  assert.equal(failed.error.code, 'SPACE_NOT_WRITABLE');
  state.createError = null;
  const edited = await service.createDecisionPage(
    { ...validCreate, decision: 'A revised decision after the definite failure.' },
    { accountId: 'user-1' },
  );
  assert.equal(edited.ok, true, JSON.stringify(edited));
  assert.equal(state.calls.filter(([n]) => n === 'createPage').length, 2);
});
