import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adfToPlainText, excerpt } from '../src/domain/adf.js';
import { escapeHtml, buildDecisionPageBody, locateManagedSection, syncPageBody } from '../src/domain/page.js';
import { validateCreateInput, normalizeIssueKey } from '../src/domain/validation.js';
import { validCreate } from './fakes.js';

const pageInput = { ...validCreate, options: ['Upgrade in place', 'Migrate to the new SDK'] };
const ctx = {
  issueId: '10001', issueKey: 'ENG-123', summary: 'Upgrade <SDK> & "friends"',
  status: 'In Progress', statusId: '3', assignee: 'Ada', priority: 'High',
  descriptionExcerpt: '', sourceUrl: 'https://example.atlassian.net/browse/ENG-123',
};

test('ADF: null and string descriptions', () => {
  assert.equal(adfToPlainText(null), '');
  assert.equal(adfToPlainText(undefined), '');
  assert.equal(adfToPlainText(' plain '), 'plain');
});

test('ADF: paragraphs, lists, mentions, hard breaks', () => {
  const adf = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [
        { type: 'text', text: 'Hello ' },
        { type: 'mention', attrs: { text: '@Ada' } },
        { type: 'hardBreak' },
        { type: 'text', text: 'second line' },
      ]},
      { type: 'bulletList', content: [
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] },
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'two' }] }] },
      ]},
    ],
  };
  const text = adfToPlainText(adf);
  assert.match(text, /Hello @Ada\nsecond line/);
  assert.match(text, /- one/);
  assert.match(text, /- two/);
});

test('ADF: unknown nodes recurse, unicode survives', () => {
  const adf = { type: 'doc', content: [
    { type: 'mysteryWidget', content: [{ type: 'text', text: '决定 ✅ café' }] },
  ]};
  assert.equal(adfToPlainText(adf), '决定 ✅ café');
});

test('excerpt truncates with ellipsis and collapses whitespace', () => {
  assert.equal(excerpt('a  b\n c'), 'a b c');
  const long = excerpt('x'.repeat(600), 500);
  assert.equal(long.length, 500);
  assert.ok(long.endsWith('…'));
});

test('escapeHtml neutralizes markup and quotes', () => {
  assert.equal(
    escapeHtml(`<script>alert("x")</script> & 'y'`),
    '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;',
  );
});

test('page body: sections present, hostile input escaped, no raw script', () => {
  const body = buildDecisionPageBody({
    ctx,
    input: { ...pageInput, options: ['A <b>bold</b>'], decision: '<script>alert(1)</script>' },
    syncedAtIso: '2026-12-15T01:00:00.000Z',
  });
  for (const heading of ['Context', 'Options considered', 'Decision', 'Consequences']) {
    assert.ok(body.includes(`<h2>${heading}</h2>`), heading);
  }
  assert.ok(!body.includes('<script>'));
  assert.ok(body.includes('&lt;script&gt;'));
  assert.ok(body.includes('Upgrade &lt;SDK&gt; &amp; &quot;friends&quot;'));
  assert.ok(body.includes('data-decision-trace-managed="v1"'));
  assert.ok(body.includes('data-issue-id="10001"'));
});

test('sync preserves human-edited decision and unrelated macro byte-for-byte', () => {
  const body = buildDecisionPageBody({ ctx, input: pageInput, syncedAtIso: 't0' });
  const edited = body
    .replace('Migrate to the new SDK behind a flag.', 'REVISED by a human: ship it in January.')
    .replace('</ul>', '</ul><ac:structured-macro ac:name="toc" />');
  const result = syncPageBody(edited, { ...ctx, status: 'Done', statusId: '5' }, 't1');
  assert.ok(result.body.includes('REVISED by a human: ship it in January.'));
  assert.ok(result.body.includes('<ac:structured-macro ac:name="toc" />'));
  assert.ok(result.body.includes('<td>Done</td>'));
  assert.ok(!result.body.includes('<td>In Progress</td>'));
  // Everything after the managed table is untouched.
  const tail = edited.slice(edited.indexOf('</table>') + 8);
  assert.ok(result.body.endsWith(tail));
});

test('sync: missing managed section fails safely', () => {
  assert.equal(syncPageBody('<p>just a page</p>', ctx, 't').error, 'missing');
  assert.equal(locateManagedSection('').error, 'missing');
});

test('sync: duplicate managed section fails safely', () => {
  const body = buildDecisionPageBody({ ctx, input: pageInput, syncedAtIso: 't0' });
  assert.equal(syncPageBody(body + body, ctx, 't').error, 'duplicate');
});

test('sync: section belonging to another issue is refused', () => {
  const body = buildDecisionPageBody({ ctx, input: pageInput, syncedAtIso: 't0' });
  assert.equal(syncPageBody(body, { ...ctx, issueId: '99999' }, 't').error, 'wrong-issue');
});

test('sync: heading fallback works when editor strips marker attributes', () => {
  const body = buildDecisionPageBody({ ctx, input: pageInput, syncedAtIso: 't0' })
    .replace(' data-decision-trace-managed="v1" data-issue-id="10001"', '');
  const result = syncPageBody(body, { ...ctx, status: 'Done' }, 't1');
  assert.ok(result.body.includes('<td>Done</td>'));
  assert.ok(result.body.includes('data-decision-trace-managed="v1"')); // marker restored
});

test('validation: issue key normalization and rejection', () => {
  assert.equal(normalizeIssueKey(' eng-123 '), 'ENG-123');
  assert.equal(normalizeIssueKey('not a key'), null);
  assert.equal(normalizeIssueKey('123-ENG'), null);
  assert.equal(normalizeIssueKey(42), null);
});

test('validation: decision is required, title and space checked', () => {
  assert.equal(validateCreateInput({ ...validCreate, decision: '  ' }).result.error.code, 'INVALID_INPUT');
  assert.equal(validateCreateInput({ ...validCreate, decisionTitle: '' }).result.error.code, 'INVALID_INPUT');
  assert.equal(validateCreateInput({ ...validCreate, spaceId: 'ENG' }).result.error.code, 'INVALID_INPUT');
  assert.equal(validateCreateInput({ ...validCreate, issueKey: '??' }).result.error.code, 'INVALID_INPUT');
});

test('validation: length limits and option parsing', () => {
  assert.ok(validateCreateInput({ ...validCreate, context: 'x'.repeat(5001) }).result);
  assert.ok(validateCreateInput({ ...validCreate, options: Array(21).fill('o').join('\n') }).result);
  const { value } = validateCreateInput({ ...validCreate, options: ' A \n\n B \n' });
  assert.deepEqual(value.options, ['A', 'B']);
});

test('validation: operationId shape', () => {
  assert.ok(validateCreateInput({ ...validCreate, operationId: 'x' }).result);
  assert.ok(validateCreateInput({ ...validCreate, operationId: 'has spaces in it' }).result);
  assert.equal(validateCreateInput({ ...validCreate, operationId: undefined }).value.operationId, null);
});

test('sync: deleted managed table does not claim a later human table', () => {
  const body = `<h2>${'Jira context — updated by Decision Trace'}</h2><p>The managed table was deleted.</p>`
    + '<h2>Decision</h2><table><tbody><tr><td>Human rationale</td></tr></tbody></table>';
  assert.equal(syncPageBody(body, ctx, 't').error, 'missing');
});

test('sync: marker on a nested span is not a managed table', () => {
  const body = '<table><tbody><tr><td><span data-decision-trace-managed="v1">human</span></td></tr></tbody></table>';
  assert.equal(locateManagedSection(body).error, 'missing');
});

test('sync: fallback retains conflicting issue identity for the service to reject', () => {
  const body = buildDecisionPageBody({ ctx, input: pageInput, syncedAtIso: 't0' })
    .replace(' data-decision-trace-managed="v1"', '');
  const located = locateManagedSection(body);
  assert.equal(located.issueId, '10001');
  assert.equal(syncPageBody(body, { ...ctx, issueId: '99999' }, 't').error, 'wrong-issue');
});

test('validation: title must be nonblank and at most 200 characters', () => {
  assert.equal(validateCreateInput({ ...validCreate, decisionTitle: '   ' }).result.error.code, 'INVALID_INPUT');
  assert.equal(validateCreateInput({ ...validCreate, decisionTitle: undefined }).result.error.code, 'INVALID_INPUT');
  assert.equal(validateCreateInput({ ...validCreate, decisionTitle: 42 }).result.error.code, 'INVALID_INPUT');
  assert.equal(validateCreateInput({ ...validCreate, decisionTitle: 'x'.repeat(201) }).result.error.code, 'INVALID_INPUT');
  const atLimit = validateCreateInput({ ...validCreate, decisionTitle: ` ${'x'.repeat(200)} ` });
  assert.equal(atLimit.value.decisionTitle.length, 200);
});
