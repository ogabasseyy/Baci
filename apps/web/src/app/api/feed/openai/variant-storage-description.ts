import { canonicalizeCommerceVariantAxis } from '@baci/shared/lib/commerce-variant-axis';
import { sanitizeText } from '@/lib/sanitize-core';
import { isUnsupportedSpecValue } from '@/lib/storefront-specs/is-unsupported-spec-value';
import { canonicalizeVariantAxis } from '@/lib/storefront-specs/variant-attributes';
import { getFirstAcceptedSpecValue } from '../google-merchant/get-first-accepted-spec-value';
import type { OpenAIFeedProduct, OpenAIFeedVariant } from './feed-data';

const labels = [
  ['processor', 'Processor'],
  ['ram', 'RAM'],
  ['screen_size', 'Display'],
  ['camera', 'Main camera'],
  ['graphics', 'Graphics'],
  ['color', 'Colour'],
  ['connectivity', 'Connectivity'],
  ['sim', 'SIM'],
  ['network', 'Network'],
  ['finish', 'Finish'],
] as const;

type Model = Pick<
  OpenAIFeedProduct,
  | 'name'
  | 'product_key_specs'
  | 'variants'
  | 'categories'
  | 'category'
  | 'category_slug'
>;

function axisName(key: string) {
  const axis =
    canonicalizeCommerceVariantAxis(key) ?? canonicalizeVariantAxis(key);
  if (axis === 'cpu' || axis === 'chipset') return 'processor';
  if (
    axis === 'display' ||
    axis === 'display_size' ||
    axis === 'screen_size_inches'
  )
    return 'screen_size';
  if (axis === 'main_camera_mp') return 'camera';
  if (axis === 'memory' || axis === 'ram_gb') return 'ram';
  return axis;
}

function addSharedSpecs(product: Model, values: Map<string, string>) {
  const specs = product.product_key_specs;
  if (!specs) return;
  const variable = new Set(
    product.variants?.flatMap((v) =>
      Object.keys(v.attributes ?? {}).map(axisName)
    )
  );
  const shared = [
    ['processor', 'chipset', ''],
    ['ram', 'ram_gb', 'GB'],
    ['screen_size', 'screen_size_inches', ' inches'],
    ['camera', 'main_camera_mp', 'MP'],
  ] as const;
  for (const [axis, key, unit] of shared) {
    if (values.has(axis) || variable.has(axis)) continue;
    const raw = getFirstAcceptedSpecValue(product, key, specs[key]);
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0 && unit)
      values.set(axis, `${raw}${unit}`);
    if (typeof raw === 'string' && key === 'chipset') {
      const text = sanitizeText(raw, 200);
      if (!isUnsupportedSpecValue(text)) values.set(axis, text);
    }
  }
}

// Parent prose can describe a different configuration. Only publish known
// storefront fields, using the selected variant before group normalization.
export function variantStorageDescription(
  fallback: string,
  product: Model,
  variant?: OpenAIFeedVariant
): string {
  if (!variant) return fallback;
  const values = new Map<string, string>();
  for (const [key, raw] of Object.entries(variant.attributes ?? {})) {
    const axis = axisName(key);
    if (!axis || (typeof raw !== 'string' && typeof raw !== 'number')) continue;
    const value = sanitizeText(String(raw), 200);
    if (isUnsupportedSpecValue(value)) continue;
    if (!values.has(axis) || canonicalizeVariantAxis(key) === axis)
      values.set(axis, value);
  }
  const storage = values.get('storage');
  if (!storage) return fallback;
  addSharedSpecs(product, values);
  const details = [
    `${sanitizeText(product.name, 300)} with ${storage} storage.`,
  ];
  for (const [axis, label] of labels) {
    const value = values.get(axis);
    if (value) details.push(`${label}: ${value}.`);
  }
  return details.join(' ');
}
