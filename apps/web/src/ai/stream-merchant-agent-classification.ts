import { APICallError, type UIMessageChunk } from 'ai';

export const SAFE_PROVIDER_ERROR_MESSAGE =
  'The assistant is temporarily unavailable. Please try again.';

const RETRYABLE_HTTP_STATUSES = new Set<number>([
  401, 403, 408, 429, 500, 502, 503, 504,
]);

const RETRYABLE_MESSAGE_PATTERNS = [
  /\b(401|403|408|429|500|502|503|504)\b/i,
  /invalid.?api.?key|incorrect api key|unauthorized|authentication/i,
  /rate.?limit|quota|insufficient_quota|credit_balance_exhausted|no credits remaining|resource.?exhausted|too many requests/i,
  /overloaded|temporar(?:y|ily) unavailable|service unavailable/i,
  /timeout|timed out|etimedout|econnreset|econnrefused|fetch failed|network/i,
  /model.*not found|deprecated|unsupported model/i,
];

const MEANINGFUL_TOOL_OR_MEDIA_TYPES = new Set<string>([
  'tool-input-start',
  'tool-input-delta',
  'tool-input-available',
  'tool-output-available',
  'tool-output-error',
  'file',
  'source-url',
  'source-document',
]);

export function isMeaningfulUIMessageChunk(chunk: UIMessageChunk): boolean {
  if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') {
    return typeof chunk.delta === 'string' && chunk.delta.length > 0;
  }
  return (
    MEANINGFUL_TOOL_OR_MEDIA_TYPES.has(chunk.type) ||
    chunk.type.startsWith('data-')
  );
}

export function isRetryableMerchantAgentError(error: unknown): boolean {
  if (!error) return false;
  if (APICallError.isInstance(error)) {
    if (error.isRetryable) return true;
    if (
      typeof error.statusCode === 'number' &&
      (RETRYABLE_HTTP_STATUSES.has(error.statusCode) ||
        error.statusCode === 404)
    ) {
      return true;
    }
  }
  if (typeof error === 'object' && error !== null) {
    const record = error as Record<string, unknown>;
    if (
      typeof record.statusCode === 'number' &&
      (RETRYABLE_HTTP_STATUSES.has(record.statusCode) ||
        record.statusCode === 404)
    ) {
      return true;
    }
    if (record.isRetryable === true) return true;
    if ('cause' in record && isRetryableMerchantAgentError(record.cause)) {
      return true;
    }
    if ('error' in record && isRetryableMerchantAgentError(record.error)) {
      return true;
    }
    const nestedFields = [record.type, record.code, record.message]
      .filter((value): value is string => typeof value === 'string')
      .join(' ');
    if (
      nestedFields.length > 0 &&
      RETRYABLE_MESSAGE_PATTERNS.some((pattern) => pattern.test(nestedFields))
    ) {
      return true;
    }
  }
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  return RETRYABLE_MESSAGE_PATTERNS.some((pattern) => pattern.test(message));
}
