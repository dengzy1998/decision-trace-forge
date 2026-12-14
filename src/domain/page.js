// Confluence storage-format generation and managed-section sync.
//
// Page contract: exactly one managed table carries the Jira context that
// Decision Trace may refresh. Everything outside that table — Context,
// Options considered, Decision, Consequences, and any later human edits,
// macros or links — is carried through unchanged in the submitted body
// during sync (Confluence may still normalize stored content). If the managed
// section is missing, duplicated, or belongs to another issue, sync stops
// with MANAGED_SECTION_CHANGED instead of guessing.

export const MANAGED_HEADING = 'Jira context — updated by Decision Trace';
const MARKER = 'data-decision-trace-managed="v1"';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function paragraphs(text) {
  const clean = String(text || '').trim();
  if (!clean) return '<p><em>Not recorded yet.</em></p>';
  return clean
    .split(/\n{2,}/)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br />')}</p>`)
    .join('');
}

function safeHttpsUrl(url) {
  return typeof url === 'string' && /^https:\/\/[^\s"'<>]+$/.test(url) ? url : null;
}

/** The app-owned context table. `ctx` is a normalized issue context. */
export function managedSection(ctx, syncedAtIso) {
  const url = safeHttpsUrl(ctx.sourceUrl);
  const issueCell = url
    ? `<a href="${escapeHtml(url)}">${escapeHtml(ctx.issueKey)}</a>`
    : escapeHtml(ctx.issueKey);
  const rows = [
    ['Issue', issueCell],
    ['Summary', escapeHtml(ctx.summary)],
    ['Status', escapeHtml(ctx.status)],
    ['Assignee', escapeHtml(ctx.assignee || 'Unassigned')],
    ['Priority', escapeHtml(ctx.priority || 'Not set')],
  ];
  if (ctx.descriptionExcerpt) {
    rows.push(['Description excerpt', escapeHtml(ctx.descriptionExcerpt)]);
  }
  rows.push(['Last synced', escapeHtml(syncedAtIso)]);
  const body = rows
    .map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td>${value}</td></tr>`)
    .join('');
  return `<table ${MARKER} data-issue-id="${escapeHtml(ctx.issueId)}"><tbody>${body}</tbody></table>`;
}

export function buildDecisionPageBody({ ctx, input, syncedAtIso }) {
  const options = input.options.length
    ? `<ul>${input.options.map((o) => `<li>${escapeHtml(o)}</li>`).join('')}</ul>`
    : '<p><em>No alternatives recorded yet.</em></p>';
  return [
    `<h2>${escapeHtml(MANAGED_HEADING)}</h2>`,
    managedSection(ctx, syncedAtIso),
    '<p><em>Decision Trace refreshes only the table above. Edit the sections below freely — sync preserves them.</em></p>',
    '<h2>Context</h2>',
    paragraphs(input.context),
    '<h2>Options considered</h2>',
    options,
    '<h2>Decision</h2>',
    paragraphs(input.decision),
    '<h2>Consequences</h2>',
    paragraphs(input.consequences),
  ].join('');
}

function countOccurrences(haystack, needle) {
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

/**
 * Locate the managed table in a page body.
 * Primary: the marker attribute. Fallback (editor round-trips can strip
 * unknown attributes): exactly one managed heading followed by a table.
 * Returns {start, end, issueId|null} or {error: 'missing'|'duplicate'}.
 */
export function locateManagedSection(body) {
  const text = String(body || '');
  const markers = countOccurrences(text, MARKER);
  const headings = countOccurrences(text, MANAGED_HEADING);
  if (markers > 1 || headings > 1) return { error: 'duplicate' };
  if (markers === 1) {
    const markerIndex = text.indexOf(MARKER);
    const start = text.lastIndexOf('<table', markerIndex);
    if (start === -1) return { error: 'missing' };
    const openTagEnd = text.indexOf('>', start);
    // The marker must be an attribute of the table's opening tag, not text
    // or a nested element inside some human-written table.
    if (openTagEnd === -1 || markerIndex > openTagEnd) return { error: 'missing' };
    const close = text.indexOf('</table>', markerIndex);
    if (close === -1) return { error: 'missing' };
    const openTag = text.slice(start, openTagEnd + 1);
    const idMatch = openTag.match(/data-issue-id="([^"]*)"/);
    // A nested table inside the managed section means a human restructured
    // it; refuse rather than truncate their content.
    const inner = text.slice(start + 6, close);
    if (inner.includes('<table')) return { error: 'duplicate' };
    return { start, end: close + '</table>'.length, issueId: idMatch ? idMatch[1] : null };
  }
  if (headings === 1) {
    // Fallback for editor round-trips that strip marker attributes: only
    // accept a table immediately following the managed heading element.
    // A heading whose table was deleted must never claim a later human
    // table. Issue identity is read from the table if it survived; when
    // it did not, the service requires a stored link as ownership proof.
    const headingRe = new RegExp(
      `<h2[^>]*>\\s*${MANAGED_HEADING.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*</h2>\\s*`,
    );
    const match = headingRe.exec(text);
    if (!match) return { error: 'missing' };
    const start = match.index + match[0].length;
    if (!text.startsWith('<table', start)) return { error: 'missing' };
    const openTagEnd = text.indexOf('>', start);
    const close = text.indexOf('</table>', start);
    if (openTagEnd === -1 || close === -1) return { error: 'missing' };
    const inner = text.slice(start + 6, close);
    if (inner.includes('<table')) return { error: 'duplicate' };
    const openTag = text.slice(start, openTagEnd + 1);
    const idMatch = openTag.match(/data-issue-id="([^"]*)"/);
    return { start, end: close + '</table>'.length, issueId: idMatch ? idMatch[1] : null };
  }
  return { error: 'missing' };
}

/**
 * Replace only the managed table with fresh Jira context.
 * Returns {body} or {error} — never modifies human sections.
 */
export function syncPageBody(body, ctx, syncedAtIso) {
  const located = locateManagedSection(body);
  if (located.error) return { error: located.error };
  if (located.issueId !== null && String(located.issueId) !== String(ctx.issueId)) {
    return { error: 'wrong-issue' };
  }
  const next = `${String(body).slice(0, located.start)}${managedSection(ctx, syncedAtIso)}${String(body).slice(located.end)}`;
  return { body: next };
}

/** cyrb53 — small stable hash for "has the source changed?" checks. */
export function hashText(material) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < material.length; i += 1) {
    const ch = material.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export function sourceHash(ctx) {
  return hashText([
    ctx.issueId, ctx.issueKey, ctx.summary, ctx.status, ctx.statusId,
    ctx.assignee || '', ctx.priority || '', ctx.descriptionExcerpt || '',
    ctx.sourceUrl || '',
  ].join('\u0000'));
}
