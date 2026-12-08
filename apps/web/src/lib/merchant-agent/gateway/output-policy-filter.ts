import type { DataExposurePolicy } from '@baci/shared/contracts';

const PII_KEY_PATTERN =
  /^(?:customer_?email|email|customer_?phone|phone|mobile|shipping_?address|billing_?address|address|street|bank_?account|account_?number|bvn|nin|ip_?address)$/i;

const SUMMARY_STRIP_ARRAY_KEYS = new Set([
  'items',
  'line_items',
  'lineItems',
  'events',
  'history',
  'raw',
  'metadata',
]);

function transformValue(
  value: unknown,
  policy: Exclude<DataExposurePolicy, 'full'>,
  depth = 0
): unknown {
  if (depth > 8 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((entry) => transformValue(entry, policy, depth + 1));
  }
  if (typeof value !== 'object') return value;

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (PII_KEY_PATTERN.test(key)) {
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
 * before leaving the Universal Execution Gateway.
 */
export function applyOutputExposurePolicy<T>(
  data: T,
  policy: DataExposurePolicy
): T {
  if (policy === 'full') return data;
  return transformValue(data, policy) as T;
}
