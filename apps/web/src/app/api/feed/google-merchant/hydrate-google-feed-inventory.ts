import { cacheLife, cacheTag } from 'next/cache';
import { createAnonClient } from '@/lib/supabase/anon';
import {
  applyGoogleFeedInventoryOverlay,
  type GoogleFeedInventoryOverlay,
} from './apply-google-feed-inventory-overlay';
import { buildGoogleFeedInventoryOverlay } from './build-google-feed-inventory-overlay';
import type { FeedProduct } from './feed-types';
import { findGoogleFeedProductsNeedingDeltaOverlay } from './find-google-feed-products-needing-delta-overlay';

const FEED_INVENTORY_OVERLAY_CACHE_LIFE = {
  stale: 60,
  revalidate: 60,
  expire: 300,
} as const;

function applyFeedInventoryCacheTags(merchantId: string): void {
  cacheLife(FEED_INVENTORY_OVERLAY_CACHE_LIFE);
  cacheTag(
    'google-merchant-feed',
    'products',
    'product-inventory',
    `merchant-products-${merchantId}`,
    `merchant-feed-${merchantId}`
  );
}

async function getCachedGoogleFeedInventoryOverlay(
  merchantId: string
): Promise<GoogleFeedInventoryOverlay> {
  'use cache';
  applyFeedInventoryCacheTags(merchantId);

  return await buildGoogleFeedInventoryOverlay(createAnonClient(), merchantId);
}

async function getCachedGoogleFeedDeltaInventoryOverlay(
  merchantId: string,
  sortedMissingIds: string[]
): Promise<GoogleFeedInventoryOverlay> {
  'use cache';
  applyFeedInventoryCacheTags(merchantId);

  return await buildGoogleFeedInventoryOverlay(
    createAnonClient(),
    merchantId,
    sortedMissingIds
  );
}

export async function hydrateGoogleMerchantFeedProducts(
  merchantId: string,
  products: FeedProduct[]
): Promise<FeedProduct[]> {
  if (products.length === 0) return products;
  const cachedOverlay = await getCachedGoogleFeedInventoryOverlay(merchantId);
  const missingIds = findGoogleFeedProductsNeedingDeltaOverlay(
    products,
    cachedOverlay
  );
  if (missingIds.length === 0) {
    return applyGoogleFeedInventoryOverlay(products, cachedOverlay);
  }
  const sortedMissingIds = [...missingIds].sort();
  const deltaOverlay = await getCachedGoogleFeedDeltaInventoryOverlay(
    merchantId,
    sortedMissingIds
  );
  return applyGoogleFeedInventoryOverlay(products, {
    completeActiveSet: cachedOverlay.completeActiveSet,
    products: { ...cachedOverlay.products, ...deltaOverlay.products },
    variants: { ...cachedOverlay.variants, ...deltaOverlay.variants },
  });
}
