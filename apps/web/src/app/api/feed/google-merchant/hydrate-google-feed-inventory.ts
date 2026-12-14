import type { SupabaseClient } from '@supabase/supabase-js';
import { cacheLife, cacheTag } from 'next/cache';
import { chunkValues } from '@/lib/chunk-values';
import { createAnonClient } from '@/lib/supabase/anon';
import type { FeedProduct } from './feed-types';

const PRODUCTS_PAGE_SIZE = 1000;
const MAX_OVERLAY_PRODUCTS = 10_000;
const ANCHOR_BATCH_SIZE = 100;
const VARIANT_BATCH_SIZE = 200;
const BATCH_CONCURRENCY = 5;

interface ProductPolicyRow {
  id: string;
  status: string | null;
  has_variants: boolean | null;
  inventory_tracking_policy: string | null;
}

interface AnchorPolicyRow {
  product_id: string;
  effective_policy: string;
  available_units: number | null;
}

interface StorefrontVariantPolicyRow {
  id: string;
  product_id: string;
  effective_policy?: string | null;
  available_units?: number | null;
}

export interface GoogleFeedProductOverlayEntry {
  status: string | null;
  hasVariants: boolean | null;
  inventoryTrackingPolicy: string | null;
  effectivePolicy?: string;
  availableUnits?: number;
}

export interface GoogleFeedVariantOverlayEntry {
  effectivePolicy?: string | null;
  availableUnits?: number | null;
}

export interface GoogleFeedInventoryOverlay {
  products: Record<string, GoogleFeedProductOverlayEntry>;
  variants: Record<string, GoogleFeedVariantOverlayEntry>;
}

function isSerializedPolicy(
  policy: string | null | undefined
): policy is 'serialized_strict' | 'serialized_then_unlimited' {
  return (
    policy === 'serialized_strict' || policy === 'serialized_then_unlimited'
  );
}

async function runConcurrentBatches(
  batches: string[][],
  worker: (batch: string[]) => Promise<void>
): Promise<void> {
  for (let start = 0; start < batches.length; start += BATCH_CONCURRENCY) {
    await Promise.all(
      batches.slice(start, start + BATCH_CONCURRENCY).map(worker)
    );
  }
}

export async function buildGoogleFeedInventoryOverlay(
  supabase: SupabaseClient,
  merchantId: string
): Promise<GoogleFeedInventoryOverlay> {
  const productRows: ProductPolicyRow[] = [];
  for (
    let offset = 0;
    productRows.length < MAX_OVERLAY_PRODUCTS;
    offset += PRODUCTS_PAGE_SIZE
  ) {
    const { data, error } = await supabase
      .from('products')
      .select('id, status, has_variants, inventory_tracking_policy')
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .order('id', { ascending: true })
      .range(offset, offset + PRODUCTS_PAGE_SIZE - 1);
    if (error) {
      throw new Error('Failed to fetch feed product inventory policies');
    }
    const page = (data ?? []) as ProductPolicyRow[];
    productRows.push(
      ...page.slice(0, MAX_OVERLAY_PRODUCTS - productRows.length)
    );
    if (page.length < PRODUCTS_PAGE_SIZE) break;
  }

  const products: Record<string, GoogleFeedProductOverlayEntry> = {};
  const variants: Record<string, GoogleFeedVariantOverlayEntry> = {};
  const simpleIds: string[] = [];
  const variantProductIds: string[] = [];

  for (const row of productRows) {
    const key = row.id.toLowerCase();
    products[key] = {
      status: row.status,
      hasVariants: row.has_variants,
      inventoryTrackingPolicy: row.inventory_tracking_policy,
    };
    if (row.has_variants === true) {
      variantProductIds.push(row.id);
    } else {
      simpleIds.push(row.id);
    }
  }

  const resolvedSimpleIds = new Set<string>();
  await Promise.all([
    runConcurrentBatches(
      chunkValues(simpleIds, ANCHOR_BATCH_SIZE),
      async (batch) => {
        const { data, error } = await supabase.rpc(
          'get_mcp_search_serialized_anchor_policies',
          {
            p_product_ids: batch,
            p_merchant_id: merchantId,
          }
        );
        if (error) {
          throw new Error('Failed to fetch feed serialized anchor policies');
        }
        for (const row of (data ?? []) as AnchorPolicyRow[]) {
          if (
            typeof row.product_id !== 'string' ||
            !isSerializedPolicy(row.effective_policy)
          ) {
            continue;
          }
          const key = row.product_id.toLowerCase();
          resolvedSimpleIds.add(key);
          const existing = products[key];
          if (existing) {
            existing.effectivePolicy = row.effective_policy;
            existing.availableUnits =
              typeof row.available_units === 'number' ? row.available_units : 0;
          }
        }
      }
    ),
    runConcurrentBatches(
      chunkValues(variantProductIds, VARIANT_BATCH_SIZE),
      async (batch) => {
        for (let offset = 0; ; offset += PRODUCTS_PAGE_SIZE) {
          const { data, error } = await supabase
            .rpc('get_storefront_product_variants', { p_product_ids: batch })
            .order('id', { ascending: true })
            .range(offset, offset + PRODUCTS_PAGE_SIZE - 1);
          if (error) {
            throw new Error(
              'Failed to fetch feed variant serialized inventory'
            );
          }
          const page = (data ?? []) as StorefrontVariantPolicyRow[];
          for (const row of page) {
            variants[
              `${row.product_id.toLowerCase()}:${row.id.toLowerCase()}`
            ] = {
              effectivePolicy: row.effective_policy ?? null,
              availableUnits:
                typeof row.available_units === 'number'
                  ? row.available_units
                  : null,
            };
          }
          if (page.length < PRODUCTS_PAGE_SIZE) break;
        }
      }
    ),
  ]);

  for (const id of simpleIds) {
    const key = id.toLowerCase();
    const entry = products[key];
    if (
      entry &&
      !resolvedSimpleIds.has(key) &&
      isSerializedPolicy(entry.inventoryTrackingPolicy)
    ) {
      entry.effectivePolicy = 'off';
    }
  }

  return { products, variants };
}

export function applyGoogleFeedInventoryOverlay(
  products: FeedProduct[],
  overlay: GoogleFeedInventoryOverlay
): FeedProduct[] {
  return products.map((product) => {
    const productKey = product.id.toLowerCase();
    const productEntry = overlay.products[productKey];
    const nextVariants = product.variants?.map((variant) => {
      const variantEntry =
        overlay.variants[`${productKey}:${variant.id.toLowerCase()}`];
      if (!variantEntry) return variant;
      return {
        ...variant,
        ...(variantEntry.effectivePolicy != null
          ? { effective_policy: variantEntry.effectivePolicy }
          : {}),
        ...(variantEntry.availableUnits != null
          ? { available_units: variantEntry.availableUnits }
          : {}),
      };
    });

    return {
      ...product,
      ...(productEntry
        ? {
            status: productEntry.status ?? product.status,
            has_variants: productEntry.hasVariants ?? product.has_variants,
            inventory_tracking_policy:
              productEntry.inventoryTrackingPolicy ??
              product.inventory_tracking_policy,
            ...(productEntry.effectivePolicy !== undefined
              ? { effective_policy: productEntry.effectivePolicy }
              : {}),
            ...(productEntry.availableUnits !== undefined
              ? { available_units: productEntry.availableUnits }
              : {}),
          }
        : {}),
      ...(nextVariants ? { variants: nextVariants } : {}),
    };
  });
}

async function getCachedGoogleFeedInventoryOverlay(
  merchantId: string
): Promise<GoogleFeedInventoryOverlay> {
  'use cache';
  cacheLife('products');
  cacheTag('google-merchant-feed', 'products', `merchant-feed-${merchantId}`);

  return await buildGoogleFeedInventoryOverlay(createAnonClient(), merchantId);
}

export async function hydrateGoogleMerchantFeedProducts(
  merchantId: string,
  products: FeedProduct[]
): Promise<FeedProduct[]> {
  if (products.length === 0) {
    return products;
  }
  const overlay = await getCachedGoogleFeedInventoryOverlay(merchantId);
  return applyGoogleFeedInventoryOverlay(products, overlay);
}
