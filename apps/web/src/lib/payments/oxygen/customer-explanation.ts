import { redactOxygenDiagnosticText } from './redact-diagnostic';

const MAX_CUSTOMER_EXPLANATION_LENGTH = 300;
const BOILERPLATE_RECTIONS = new Set([
  'an error occurred',
  'bad request',
  'error',
  'failed',
  'forbidden',
  'internal server error',
  'not found',
  'request failed',
  'service unavailable',
  'something went wrong',
  'unauthorized',
  'unknown error',
]);
const SENSITIVE_NUMBER_GROUP =
  /\b(bvn|nin|account(?:\s*(?:no|num|number))?|otp|pin|phone|mobile|ssn|card)\b[\s:#=-]*\d[\d\s-]{2,}\d/gi;
const LONG_DIGIT_SEQUENCE = /(?<!\d)\+?\d[\d\s-]{4,}\d(?!\d)/g;

/**
 * Produces a bounded, non-PII, customer-displayable explanation from an Oxygen
 * provider message, or returns `undefined` when no helpful explanation survives
 * redaction and boilerplate filtering.
 */
export function sanitizeOxygenCustomerExplanation(
  text: string | null | undefined,
  payload?: unknown,
  secrets: string[] = []
): string | undefined {
  if (!text) return undefined;
  // Scrub structured patterns (emails, URLs, tokens, long digit IDs) before
  // contextual literal matching so first-name matches cannot fracture emails.
  const preScrubbed = text
    .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(
      /\b(?:token|secret|api[_ -]?key|password|authorization)\b["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi,
      'credential [redacted]'
    )
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted]')
    .replace(/https?:\/\/[^\s<>]+/gi, '[redacted URL]')
    .replace(SENSITIVE_NUMBER_GROUP, '$1 [redacted]')
    .replace(LONG_DIGIT_SEQUENCE, '[redacted]');

  const redacted = redactOxygenDiagnosticText(
    preScrubbed,
    payload,
    secrets,
    false
  )
    .replace(/\s+/g, ' ')
    .replace(/^[\s:;-]+|[\s:;-]+$/g, '')
    .trim();

  if (!redacted) return undefined;
  const lower = redacted.toLowerCase().replace(/[.!?]+$/g, '');
  if (BOILERPLATE_RECTIONS.has(lower)) return undefined;

  const meaningful = redacted
    .replace(/\[redacted(?:\s+URL)?\]/gi, '')
    .replace(/[^a-z0-9]/gi, '');
  if (meaningful.length < 8) return undefined;

  if (redacted.length <= MAX_CUSTOMER_EXPLANATION_LENGTH) return redacted;
  return `${redacted.slice(0, MAX_CUSTOMER_EXPLANATION_LENGTH - 1).trimEnd()}…`;
}
