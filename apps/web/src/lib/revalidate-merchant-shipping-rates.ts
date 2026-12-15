import { revalidateTag } from 'next/cache';
import { normalizeMerchantId } from './normalize-merchant-id';
import { evictMerchantGiglBenchmarkDiscoveryCache } from './storefront-product/run-gigl-benchmark-discovery';

export function getMerchantShippingRatesCacheTag(merchantId: string): string {
  return `merchant-shipping-rates-${merchantId}`;
}

/**
 * Hard-expires cached merchant shipping zones/rates and per-merchant GIGL
 * structured-data tariff entries immediately after a merchant mutates shipping
 * zones, locations, rates, or shipping provider settings.
 */
export function revalidateMerchantShippingRates(merchantId: string): void {
  const normalizedMerchantId = normalizeMerchantId(merchantId);
  if (!normalizedMerchantId) {
    return;
  }

  evictMerchantGiglBenchmarkDiscoveryCache(normalizedMerchantId);
  revalidateTag(getMerchantShippingRatesCacheTag(normalizedMerchantId), {
    expire: 0,
  });
}
