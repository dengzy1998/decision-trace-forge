// Extract plain text from Jira Atlassian Document Format (ADF).
// Raw ADF is never pasted into Confluence storage format.

const BLOCK_TYPES = new Set([
  'paragraph', 'heading', 'blockquote', 'codeBlock', 'listItem',
  'bulletList', 'orderedList', 'panel', 'table', 'tableRow',
]);

function walk(node, out) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.text === 'string') out.push(node.text);
  const attrs = node.attrs || {};
  switch (node.type) {
    case 'hardBreak':
      out.push('\n');
      break;
    case 'mention':
      if (attrs.text) out.push(String(attrs.text));
      break;
    case 'emoji':
      if (attrs.text) out.push(String(attrs.text));
      break;
    case 'inlineCard':
    case 'blockCard':
      if (attrs.url) out.push(String(attrs.url));
      break;
    case 'listItem':
      out.push('- ');
      break;
    default:
      break;
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) walk(child, out);
  }
  if (BLOCK_TYPES.has(node.type)) out.push('\n');
}

export function adfToPlainText(adf) {
  // Some Jira fields can still be plain strings on older configurations.
  if (typeof adf === 'string') return adf.trim();
  if (!adf || typeof adf !== 'object') return '';
  const out = [];
  walk(adf, out);
  return out
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function excerpt(text, max = 500) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}
