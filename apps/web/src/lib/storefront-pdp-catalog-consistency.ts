import {
  canonicalizeCommerceVariantAxis,
  normalizeCommerceVariantOption,
} from '@baci/shared/lib/commerce-variant-axis';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import type { Json } from '@/types/supabase';

function record(value: Json | undefined): value is Record<string, Json> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Keep declared order and labels for equivalent options. Never turn arbitrary
// supplier metadata into new purchase axes or infer a missing SKU value.
function reconcileOptions(source: Json, variants: Json[], productId: string) {
  const ambiguous = new Set<string>();
  const seen = new Set<string>();
  const live = new Map<string, Map<string, string>>();
  const complete = new Map<string, number>();
  for (const row of variants) {
    if (
      !record(row) ||
      typeof row.id !== 'string' ||
      !row.id.trim() ||
      seen.has(row.id) ||
      row.product_id !== productId ||
      !record(row.attributes)
    )
      return source;
    seen.add(row.id);
    const filled = new Map<string, string>();
    for (const [key, value] of Object.entries(row.attributes)) {
      const axis = canonicalizeCommerceVariantAxis(key);
      if (
        typeof axis !== 'string' ||
        axis === 'condition' ||
        typeof value !== 'string'
      )
        continue;
      const option = normalizeCommerceVariantOption(axis, value);
      if (!option) continue;
      let options = live.get(axis);
      if (!options) {
        options = new Map();
        live.set(axis, options);
      }
      if (!options.has(option)) options.set(option, value.trim());
      if (filled.has(axis) && filled.get(axis) !== option) ambiguous.add(axis);
      filled.set(axis, option);
    }
    for (const axis of filled.keys())
      complete.set(axis, (complete.get(axis) ?? 0) + 1);
  }
  function resolve(key: string, values: Json): Json {
    const axis = canonicalizeCommerceVariantAxis(key);
    const declared = typeof values === 'string' ? [values] : values;
    if (
      typeof axis !== 'string' ||
      ambiguous.has(axis) ||
      complete.get(axis) !== variants.length ||
      !Array.isArray(declared)
    )
      return values;
    const options = live.get(axis);
    if (!options?.size) return values;
    const remaining = new Map(options);
    const keep = declared.filter((v) =>
      remaining.delete(normalizeCommerceVariantOption(axis, v))
    );
    const reconciled = [...keep, ...remaining.values()];
    return typeof values === 'string' && reconciled.length === 1
      ? (reconciled[0] ?? values)
      : reconciled;
  }
  if (Array.isArray(source))
    return source.map((entry) =>
      record(entry) &&
      typeof entry.param === 'string' &&
      (Array.isArray(entry.options) || typeof entry.options === 'string')
        ? { ...entry, options: resolve(entry.param, entry.options) }
        : entry
    );
  if (!record(source)) return source;
  return Object.fromEntries(
    Object.entries(source).map(([key, values]) => [key, resolve(key, values)])
  );
}

// Custom JSON-LD can carry both nested offers and standalone graph nodes.
// Bound traversal of merchant JSON and omit excessive nesting.
function withoutSavedOffers(value: Json, depth = 0): Json | undefined {
  if (depth > 32) return undefined;
  if (Array.isArray(value))
    return value
      .map((entry) => withoutSavedOffers(entry, depth + 1))
      .filter((entry) => entry !== undefined);
  if (!record(value)) return value;
  const types = value['@type'];
  if (
    (Array.isArray(types) ? types : [types]).some(
      (t) =>
        typeof t === 'string' &&
        /(?:^|[/:#])(?:Aggregate)?Offer$/i.test(t.trim())
    )
  )
    return undefined;
  const fields: [string, Json][] = [];
  for (const [key, child] of Object.entries(value)) {
    if (/(?:^|[/:#])offers$/i.test(key)) continue;
    const cleaned = withoutSavedOffers(child, depth + 1);
    if (cleaned !== undefined) fields.push([key, cleaned]);
  }
  return Object.fromEntries(fields);
}

/** Apply only to the complete, merchant-bound PDP snapshot, before both render paths. */
export function reconcilePdpCatalog(
  merchantId: string,
  product: Record<string, Json>
): Record<string, Json> {
  if (product.merchant_id !== merchantId) {
    return product;
  }
  const isArchivedSnapshot = product.status === 'archived';
  if (
    !isArchivedSnapshot &&
    (merchantId !== OGABASSEY_MERCHANT_ID || product.status !== 'active')
  ) {
    return product;
  }
  const result = { ...product };
  // Pricing, condition, availability and seller come from the live offer builder
  // (and archived snapshots must never leak historical saved InStock offers).
  if (record(product.schema_markup)) {
    result.schema_markup = withoutSavedOffers(product.schema_markup) ?? {};
  }
  if (merchantId !== OGABASSEY_MERCHANT_ID) {
    return result;
  }
  const variants = product.product_variants;
  if (
    product.variant_model === 'sku_matrix' &&
    typeof product.id === 'string' &&
    product.variants_truncated === false &&
    Array.isArray(variants) &&
    variants.length > 0 &&
    variants.length === product.variant_count &&
    product.variant_attributes
  ) {
    result.variant_attributes = reconcileOptions(
      product.variant_attributes,
      variants,
      product.id
    );
  }
  return result;
}
