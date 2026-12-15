import type { SupabaseClient } from '@supabase/supabase-js';
import { chunkValues } from '@/lib/chunk-values';
import type { OpenAIFeedProduct, OpenAIFeedVariant } from './feed-data';

const PUBLIC_VARIANTS_BATCH_SIZE = 200;
const PUBLIC_VARIANTS_PAGE_SIZE = 1000;
const PUBLIC_VARIANTS_CONCURRENCY = 5;

interface StorefrontProductVariantRow {
  id: string;
  product_id: string;
  sku?: string | null;
  attributes?: unknown;
  condition?: string | null;
  price_override?: number | null;
  stock_quantity?: number | null;
  primary_image?: string | null;
  effective_policy?: string | null;
  available_units?: number | null;
}

function isSerializedPolicy(
  policy: string | null | undefined
): policy is 'serialized_strict' | 'serialized_then_unlimited' {
  return (
    policy === 'serialized_strict' || policy === 'serialized_then_unlimited'
  );
}

function normalizeVariantAttributes(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string') {
      normalized[key] = value;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      normalized[key] = String(value);
    }
  }
  return normalized;
}

async function fetchPublicVariantsBatch(
  supabase: SupabaseClient,
  productIds: string[]
): Promise<StorefrontProductVariantRow[]> {
  const rows: StorefrontProductVariantRow[] = [];
  for (let offset = 0; ; offset += PUBLIC_VARIANTS_PAGE_SIZE) {
    const rpcCall = supabase.rpc('get_storefront_product_variants', {
      p_product_ids: productIds,
    });
    const ordered =
      typeof (rpcCall as { order?: unknown }).order === 'function'
        ? rpcCall.order('id', { ascending: true })
        : rpcCall;
    const supportsRange =
      typeof (ordered as { range?: unknown }).range === 'function';
    const { data, error } = supportsRange
      ? await ordered.range(offset, offset + PUBLIC_VARIANTS_PAGE_SIZE - 1)
      : await ordered;
    if (error) {
      throw new Error('Failed to fetch OpenAI feed public variants');
    }
    const page = (data ?? []) as StorefrontProductVariantRow[];
    rows.push(...page);
    if (!supportsRange || page.length < PUBLIC_VARIANTS_PAGE_SIZE) {
      break;
    }
  }
  return rows;
}

/**
 * Loads selectable public variants via `get_storefront_product_variants` when
 * `createAnonClient()` PostgREST embeds return `variants: []` due to
 * authenticated-only `product_variants` RLS.
 */
export async function hydrateOpenAIFeedPublicVariants(
  supabase: SupabaseClient,
  products: OpenAIFeedProduct[]
): Promise<void> {
  const targetProducts = products.filter(
    (product) =>
      product.has_variants === true &&
      (!product.variants || product.variants.length === 0)
  );
  if (targetProducts.length === 0) {
    return;
  }

  const productsById = new Map(
    targetProducts.map((product) => [product.id.toLowerCase(), product])
  );
  const batches = chunkValues(
    targetProducts.map((product) => product.id),
    PUBLIC_VARIANTS_BATCH_SIZE
  );
  const variantsByProductId = new Map<string, OpenAIFeedVariant[]>();

  for (
    let start = 0;
    start < batches.length;
    start += PUBLIC_VARIANTS_CONCURRENCY
  ) {
    const slice = batches.slice(start, start + PUBLIC_VARIANTS_CONCURRENCY);
    const batchResults = await Promise.all(
      slice.map((batch) => fetchPublicVariantsBatch(supabase, batch))
    );
    for (const rows of batchResults) {
      for (const row of rows) {
        if (typeof row.id !== 'string' || typeof row.product_id !== 'string') {
          continue;
        }
        const productKey = row.product_id.toLowerCase();
        const parent = productsById.get(productKey);
        if (!parent) continue;
        const list = variantsByProductId.get(productKey) ?? [];
        const resolvedSerialized = isSerializedPolicy(row.effective_policy);
        const parentIsSerialized = isSerializedPolicy(
          parent.inventory_tracking_policy
        );
        list.push({
          id: row.id,
          attributes: normalizeVariantAttributes(row.attributes),
          condition: row.condition ?? null,
          ...(typeof row.price_override === 'number'
            ? { price_override: row.price_override }
            : {}),
          ...(typeof row.stock_quantity === 'number'
            ? { stock_quantity: row.stock_quantity }
            : {}),
          ...(typeof row.sku === 'string' ? { sku: row.sku } : {}),
          ...(typeof row.primary_image === 'string'
            ? { primary_image: row.primary_image }
            : {}),
          ...(resolvedSerialized
            ? {
                effective_policy: row.effective_policy,
                available_units:
                  typeof row.available_units === 'number'
                    ? row.available_units
                    : 0,
              }
            : parentIsSerialized && row.effective_policy === 'off'
              ? {
                  inventory_tracking_policy: 'off',
                  effective_policy: 'off',
                }
              : {}),
        });
        variantsByProductId.set(productKey, list);
      }
    }
  }

  for (const product of targetProducts) {
    const loaded = variantsByProductId.get(product.id.toLowerCase());
    if (loaded && loaded.length > 0) {
      product.variants = loaded;
    }
  }
}
