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
  const live = new Map<string, Map<string, string>>();
  const complete = new Map<string, number>();
  for (const row of variants) {
    if (!record(row) || row.product_id !== productId || !record(row.attributes))
      return source;
    const filled = new Set<string>();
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
      filled.add(axis);
    }
    for (const axis of filled)
      complete.set(axis, (complete.get(axis) ?? 0) + 1);
  }
  function resolve(key: string, values: Json): Json {
    const axis = canonicalizeCommerceVariantAxis(key);
    const declared = typeof values === 'string' ? [values] : values;
    if (
      typeof axis !== 'string' ||
      complete.get(axis) !== variants.length ||
      !Array.isArray(declared) ||
      !declared.every((v) => typeof v === 'string')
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

/** Apply only to the complete, merchant-bound PDP snapshot, before both render paths. */
export function reconcilePdpCatalog(
  merchantId: string,
  product: Record<string, Json>
): Record<string, Json> {
  if (
    merchantId !== OGABASSEY_MERCHANT_ID ||
    product.merchant_id !== merchantId ||
    product.status !== 'active'
  )
    return product;
  const result = { ...product };
  // Pricing, condition, availability and seller come from the live offer builder.
  if (record(product.schema_markup)) {
    const markup = { ...product.schema_markup };
    delete markup.offers;
    result.schema_markup = markup;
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
