import { canonicalizeCommerceVariantAxis } from '@baci/shared/lib/commerce-variant-axis';
import { sanitizeText } from '@/lib/sanitize-core';
import type { OpenAIFeedVariant } from './feed-data';

const labels = [
  ['processor', 'Processor'],
  ['ram', 'RAM'],
  ['graphics', 'Graphics'],
  ['color', 'Colour'],
  ['connectivity', 'Connectivity'],
  ['sim', 'SIM'],
  ['network', 'Network'],
  ['finish', 'Finish'],
] as const;

// Parent prose can describe a different configuration. Only publish known
// storefront fields, using the selected variant before group normalization.
export function variantStorageDescription(
  fallback: string,
  name: string,
  variant?: OpenAIFeedVariant
): string {
  if (!variant) return fallback;
  const values = new Map<string, string>();
  for (const [key, raw] of Object.entries(variant.attributes ?? {})) {
    const axis = canonicalizeCommerceVariantAxis(key);
    if (!axis || (typeof raw !== 'string' && typeof raw !== 'number')) continue;
    const value = sanitizeText(String(raw), 200);
    if (value) values.set(axis, value);
  }
  const storage = values.get('storage');
  if (!storage) return fallback;
  const details = [`${sanitizeText(name, 300)} with ${storage} storage.`];
  for (const [axis, label] of labels) {
    const value = values.get(axis);
    if (value) details.push(`${label}: ${value}.`);
  }
  return details.join(' ');
}
