import type { DataExposurePolicy } from '@baci/shared/contracts';

const MAX_TRAVERSAL_DEPTH = 8;

const SENSITIVE_KEY_SUBSTRINGS: readonly string[] = [
  'email',
  'phone',
  'mobile',
  'address',
  'street',
  'customername',
  'fullname',
  'firstname',
  'lastname',
  'bankaccount',
  'accountnumber',
  'cardnumber',
  'creditcard',
  'iban',
  'routingnumber',
  'passport',
  'dateofbirth',
  'dob',
  'nationalid',
  'bvn',
  'nin',
  'ssn',
  'taxid',
  'ipaddress',
  'secret',
  'apikey',
  'password',
  'token',
];

const SUMMARY_STRIP_ARRAY_KEYS = new Set([
  'items',
  'line_items',
  'lineItems',
  'events',
  'history',
  'raw',
  'metadata',
]);

const EMAIL_VALUE_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const CARD_VALUE_PATTERN = /(?<!\+)(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g;
const PHONE_VALUE_PATTERN = /(?:\+?\d[\d\s\-()]{8,}\d)/g;

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SENSITIVE_KEY_SUBSTRINGS.some((sub) => normalized.includes(sub));
}

function scrubFreeTextPii(value: string): string {
  return value
    .replace(EMAIL_VALUE_PATTERN, '[REDACTED_EMAIL]')
    .replace(CARD_VALUE_PATTERN, '[REDACTED_NUMBER]')
    .replace(PHONE_VALUE_PATTERN, '[REDACTED_PHONE]');
}

function transformValue(
  value: unknown,
  policy: Exclude<DataExposurePolicy, 'full'>,
  depth = 0
): unknown {
  if (value === null || value === undefined) return value;
  if (depth > MAX_TRAVERSAL_DEPTH) {
    return '[REDACTED_DEPTH_LIMIT]';
  }
  if (typeof value === 'string') {
    return scrubFreeTextPii(value);
  }
  if (Array.isArray(value)) {
    return value.map((entry) => transformValue(entry, policy, depth + 1));
  }
  if (typeof value !== 'object') return value;

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(key)) {
      out[key] = '[REDACTED]';
      continue;
    }
    if (
      policy === 'summary_only' &&
      SUMMARY_STRIP_ARRAY_KEYS.has(key) &&
      Array.isArray(val)
    ) {
      out[key] = { count: val.length };
      continue;
    }
    out[key] = transformValue(val, policy, depth + 1);
  }
  return out;
}

/**
 * Enforces the capability's declared `DataExposurePolicy` on returned data
 * before leaving the Universal Execution Gateway. Redacts sensitive keys,
 * scrubs free-text PII patterns (emails, phones, card numbers), and fails
 * closed past depth 8.
 */
export function applyOutputExposurePolicy<T>(
  data: T,
  policy: DataExposurePolicy
): T {
  if (policy === 'full') return data;
  return transformValue(data, policy) as T;
}
