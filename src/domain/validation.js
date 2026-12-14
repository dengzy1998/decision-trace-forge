import { err, ErrorCodes } from './errors.js';

export const ISSUE_KEY_RE = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;

export function normalizeIssueKey(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim().toUpperCase();
  return ISSUE_KEY_RE.test(key) ? key : null;
}

function cleanText(value, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text.length > max ? null : text;
}

/** Validate + normalize create-decision-page input. Returns {value} or {result}. */
export function validateCreateInput(input = {}) {
  const issueKey = normalizeIssueKey(input.issueKey);
  if (!issueKey) {
    return { result: err(ErrorCodes.INVALID_INPUT, 'A valid Jira issue key (e.g. ENG-123) is required.') };
  }
  const spaceId = typeof input.spaceId === 'string' || typeof input.spaceId === 'number'
    ? String(input.spaceId).trim()
    : '';
  if (!/^\d+$/.test(spaceId)) {
    return { result: err(ErrorCodes.INVALID_INPUT, 'A Confluence space must be selected.') };
  }
  const decisionTitle = cleanText(input.decisionTitle ?? input.title, 200);
  if (!decisionTitle) {
    return { result: err(ErrorCodes.INVALID_INPUT, 'A decision title (max 200 characters) is required.') };
  }
  const context = cleanText(input.context, 5000);
  const decision = cleanText(input.decision, 5000);
  const consequences = cleanText(input.consequences, 5000);
  if (context === null || consequences === null) {
    return { result: err(ErrorCodes.INVALID_INPUT, 'Context and consequences must be at most 5000 characters.') };
  }
  if (!decision) {
    return {
      result: err(
        ErrorCodes.INVALID_INPUT,
        'The decision itself is required — Decision Trace never invents an approved decision.',
      ),
    };
  }
  // Options arrive newline-separated at every transport boundary.
  const rawOptions = Array.isArray(input.options)
    ? input.options
    : String(input.options ?? '').split(/\r?\n/);
  const options = rawOptions.map((o) => String(o).trim()).filter(Boolean);
  if (options.length > 20 || options.some((o) => o.length > 500)) {
    return { result: err(ErrorCodes.INVALID_INPUT, 'Provide at most 20 options, each at most 500 characters.') };
  }
  if (input.confirmCopy !== true) {
    return {
      result: err(
        ErrorCodes.INVALID_INPUT,
        'Confirm that Jira details will be copied into the selected Confluence space (confirmCopy) before creating the page.',
      ),
    };
  }
  let operationId = null;
  if (input.operationId !== undefined && input.operationId !== null && input.operationId !== '') {
    if (typeof input.operationId !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(input.operationId)) {
      return { result: err(ErrorCodes.INVALID_INPUT, 'operationId must be 8-128 letters, digits, dashes or underscores.') };
    }
    operationId = input.operationId;
  }
  return {
    value: {
      issueKey,
      spaceId,
      decisionTitle,
      context,
      options,
      decision,
      consequences,
      operationId,
      includeExcerpt: input.includeExcerpt === true,
      confirmCopy: true,
    },
  };
}

export function validateIssueKeyInput(input = {}) {
  const issueKey = normalizeIssueKey(input.issueKey);
  if (!issueKey) {
    return { result: err(ErrorCodes.INVALID_INPUT, 'A valid Jira issue key (e.g. ENG-123) is required.') };
  }
  return { value: { issueKey } };
}

export function validateSyncInput(input = {}) {
  const base = validateIssueKeyInput(input);
  if (base.result) return base;
  const pageId = typeof input.pageId === 'string' || typeof input.pageId === 'number'
    ? String(input.pageId).trim()
    : '';
  if (!/^\d+$/.test(pageId)) {
    return { result: err(ErrorCodes.INVALID_INPUT, 'A numeric Confluence page ID is required.') };
  }
  return { value: { issueKey: base.value.issueKey, pageId } };
}
