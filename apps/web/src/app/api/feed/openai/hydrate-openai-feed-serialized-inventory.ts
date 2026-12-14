import type { SupabaseClient } from '@supabase/supabase-js';
import {
  fetchPublicSerializedAvailabilityCounts,
  indexPublicSerializedAvailabilityCounts,
  PUBLIC_SERIALIZED_COUNTS_BATCH_SIZE,
} from '@/lib/public-serialized-availability-counts';
import { getEffectiveInventoryTrackingPolicy } from '@/lib/public-serialized-variant-summary';
import type { OpenAIFeedProduct } from './feed-data';
import { hydrateOpenAIFeedPublicVariants } from './hydrate-openai-feed-public-variants';

const ANCHOR_POLICY_RPC_BATCH_SIZE = 100;
const ANCHOR_POLICY_BATCH_CONCURRENCY = 5;

interface AnchorPolicyRpcRow {
  product_id: string;
  effective_policy: string;
  available_units: number | null;
}

function chunkIds(ids: string[], size: number): string[][] {
  const chunks: string[][] = [];
  for (let index = 0; index < ids.length; index += size) {
    chunks.push(ids.slice(index, index + size));
  }
  return chunks;
}

function isSerializedPolicy(
  policy: string | null | undefined
): policy is 'serialized_strict' | 'serialized_then_unlimited' {
  return (
    policy === 'serialized_strict' || policy === 'serialized_then_unlimited'
  );
}

async function hydrateSimpleProductAnchorPolicies(
  supabase: SupabaseClient,
  merchantId: string,
  simpleProducts: OpenAIFeedProduct[]
): Promise<void> {
  if (simpleProducts.length === 0) {
    return;
  }

  const resolvedAnchors = new Map<
    string,
    {
      effectivePolicy: 'serialized_strict' | 'serialized_then_unlimited';
      availableUnits: number;
    }
  >();
  const batches = chunkIds(
    simpleProducts.map((product) => product.id),
    ANCHOR_POLICY_RPC_BATCH_SIZE
  );

  for (
    let wave = 0;
    wave < batches.length;
    wave += ANCHOR_POLICY_BATCH_CONCURRENCY
  ) {
    const slice = batches.slice(wave, wave + ANCHOR_POLICY_BATCH_CONCURRENCY);
    await Promise.all(
      slice.map(async (batch) => {
        const { data, error } = await supabase.rpc(
          'get_mcp_search_serialized_anchor_policies',
          {
            p_product_ids: batch,
            p_merchant_id: merchantId,
          }
        );
        if (error) {
          console.error('DB_SERIALIZED_ANCHOR_POLICY_ERROR:', {
            error,
            merchantId,
          });
          throw new Error('Failed to fetch serialized anchor policies');
        }
        for (const row of (data ?? []) as AnchorPolicyRpcRow[]) {
          if (
            typeof row.product_id !== 'string' ||
            !isSerializedPolicy(row.effective_policy)
          ) {
            continue;
          }
          resolvedAnchors.set(row.product_id.toLowerCase(), {
            effectivePolicy: row.effective_policy,
            availableUnits:
              typeof row.available_units === 'number' ? row.available_units : 0,
          });
        }
      })
    );
  }

  const candidatesForOffOverride: OpenAIFeedProduct[] = [];
  for (const product of simpleProducts) {
    const resolved = resolvedAnchors.get(product.id.toLowerCase());
    if (resolved) {
      product.effective_policy = resolved.effectivePolicy;
      product.available_units = resolved.availableUnits;
    } else if (
      product.effective_policy === undefined &&
      isSerializedPolicy(product.inventory_tracking_policy) &&
      typeof product.status === 'string' &&
      product.status.trim().toLowerCase() === 'active'
    ) {
      candidatesForOffOverride.push(product);
    }
  }

  if (candidatesForOffOverride.length === 0) {
    return;
  }

  // `get_mcp_search_serialized_anchor_policies` scopes output to active simple
  // products on published/platform-admin merchants; verify that same merchant
  // visibility invariant before inferring an anchor `'off'` override from
  // RPC absence.
  const { data: isMerchantVisible, error: visibilityError } =
    await supabase.rpc('storefront_search_merchant_is_visible', {
      p_merchant_id: merchantId,
    });
  if (!visibilityError && isMerchantVisible === true) {
    for (const product of candidatesForOffOverride) {
      product.effective_policy = 'off';
    }
  }
}

async function hydrateVariantSerializedCounts(
  supabase: SupabaseClient,
  merchantId: string,
  variantProducts: OpenAIFeedProduct[]
): Promise<void> {
  const serializedProductIds: string[] = [];

  for (const product of variantProducts) {
    let needsSerializedCountFetch = false;
    for (const variant of product.variants ?? []) {
      if (
        isSerializedPolicy(variant.effective_policy) &&
        typeof variant.available_units === 'number'
      ) {
        continue;
      }
      const effectivePolicy = getEffectiveInventoryTrackingPolicy(
        product.inventory_tracking_policy ?? 'off',
        variant.inventory_tracking_policy
      );
      if (isSerializedPolicy(effectivePolicy)) {
        variant.effective_policy = effectivePolicy;
        needsSerializedCountFetch = true;
      } else if (
        typeof variant.inventory_tracking_policy === 'string' &&
        variant.inventory_tracking_policy.trim().toLowerCase() === 'off'
      ) {
        variant.effective_policy = 'off';
      }
    }
    if (needsSerializedCountFetch) {
      serializedProductIds.push(product.id);
    }
  }

  if (serializedProductIds.length === 0) {
    return;
  }

  const countsMap = new Map<string, number>();
  const chunks = chunkIds(
    serializedProductIds,
    PUBLIC_SERIALIZED_COUNTS_BATCH_SIZE
  );
  const chunkResults = await Promise.all(
    chunks.map((chunk) =>
      fetchPublicSerializedAvailabilityCounts(supabase, merchantId, chunk)
    )
  );
  for (const rawCounts of chunkResults) {
    for (const [key, units] of indexPublicSerializedAvailabilityCounts(
      rawCounts
    )) {
      countsMap.set(key, units);
    }
  }

  for (const product of variantProducts) {
    for (const variant of product.variants ?? []) {
      if (
        isSerializedPolicy(variant.effective_policy) &&
        typeof variant.available_units !== 'number'
      ) {
        variant.available_units =
          countsMap.get(`${product.id}:${variant.id}`) ?? 0;
      }
    }
  }
}

export async function hydrateOpenAIFeedSerializedInventory(
  supabase: SupabaseClient,
  merchantId: string,
  products: OpenAIFeedProduct[]
): Promise<void> {
  if (products.length === 0) {
    return;
  }

  await hydrateOpenAIFeedPublicVariants(supabase, products);

  const simpleProducts = products.filter(
    (product) =>
      product.has_variants !== true &&
      !product.variants?.length &&
      product.effective_policy === undefined &&
      product.available_units === undefined
  );
  const variantProducts = products.filter((product) =>
    Boolean(product.variants?.length)
  );

  await Promise.all([
    hydrateSimpleProductAnchorPolicies(supabase, merchantId, simpleProducts),
    hydrateVariantSerializedCounts(supabase, merchantId, variantProducts),
  ]);
}
