// Structured Result / error codes shared by every transport
// (Jira panel resolver, Rovo actions, MCP tools, Confluence macro).

export const ErrorCodes = Object.freeze({
  INVALID_INPUT: 'INVALID_INPUT',
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  SOURCE_UNAVAILABLE: 'SOURCE_UNAVAILABLE',
  DESTINATION_UNAVAILABLE: 'DESTINATION_UNAVAILABLE',
  CROSS_PRODUCT_UNAVAILABLE: 'CROSS_PRODUCT_UNAVAILABLE',
  SPACE_NOT_WRITABLE: 'SPACE_NOT_WRITABLE',
  RATE_LIMITED: 'RATE_LIMITED',
  PAGE_VERSION_CONFLICT: 'PAGE_VERSION_CONFLICT',
  MANAGED_SECTION_CHANGED: 'MANAGED_SECTION_CHANGED',
  CREATE_OUTCOME_UNKNOWN: 'CREATE_OUTCOME_UNKNOWN',
  PAGE_CREATED_LINK_PENDING: 'PAGE_CREATED_LINK_PENDING',
  ISSUE_SECURITY_RESTRICTED: 'ISSUE_SECURITY_RESTRICTED',
  UPSTREAM_UNAVAILABLE: 'UPSTREAM_UNAVAILABLE',
});

const RETRYABLE = new Set([
  ErrorCodes.RATE_LIMITED,
  ErrorCodes.PAGE_VERSION_CONFLICT,
  ErrorCodes.UPSTREAM_UNAVAILABLE,
  ErrorCodes.CROSS_PRODUCT_UNAVAILABLE,
]);

let counter = 0;
export function correlationId() {
  counter += 1;
  return `dt-${Date.now().toString(36)}-${counter.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

export function ok(data) {
  return { ok: true, data };
}

export function err(code, message, retryable) {
  return {
    ok: false,
    error: {
      code,
      message,
      retryable: retryable ?? RETRYABLE.has(code),
      correlationId: correlationId(),
    },
  };
}

/** Error thrown by product adapters; carries the upstream HTTP status. */
export class UpstreamError extends Error {
  constructor(status, message, { ambiguous = false } = {}) {
    super(message || `Upstream request failed (${status})`);
    this.name = 'UpstreamError';
    this.status = status;
    // ambiguous=true means the request may have been applied (e.g. a POST
    // that timed out) — callers must not blindly retry a create.
    this.ambiguous = ambiguous;
  }
}

/**
 * Map an adapter failure to a Result error. `kind` is 'source' (Jira issue)
 * or 'destination' (Confluence page/space). Permission and not-found are
 * deliberately indistinguishable so we never leak existence of content the
 * caller cannot see.
 */
export function mapUpstream(e, kind) {
  const status = e && typeof e.status === 'number' ? e.status : null;
  if (status === 401) {
    return err(ErrorCodes.AUTH_REQUIRED, 'Authorization is required. Re-authorize the app and try again.');
  }
  if (status === 429) {
    return err(ErrorCodes.RATE_LIMITED, 'Atlassian rate limit reached. Wait a moment and try again.');
  }
  if (status === 403 || status === 404) {
    if (kind === 'source') {
      return err(
        ErrorCodes.SOURCE_UNAVAILABLE,
        'This Jira issue is unavailable with your current access.',
      );
    }
    return err(
      ErrorCodes.DESTINATION_UNAVAILABLE,
      'This Confluence page or space is unavailable with your current access.',
    );
  }
  if (status === 409) {
    return err(
      ErrorCodes.PAGE_VERSION_CONFLICT,
      'The page changed while syncing. Try sync again to use the latest version.',
    );
  }
  return err(
    ErrorCodes.UPSTREAM_UNAVAILABLE,
    'Atlassian is temporarily unavailable. Try again shortly.',
  );
}
