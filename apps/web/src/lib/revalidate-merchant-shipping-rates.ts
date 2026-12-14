import { revalidateTag } from 'next/cache';
import { normalizeMerchantId } from './normalize-merchant-id';

export function getMerchantShippingRatesCacheTag(merchantId: string): string {
  return `merchant-shipping-rates-${merchantId}`;
}

/**
 * Hard-expires cached merchant shipping zones/rates used by PDP structured data
 * immediately after a merchant mutates shipping zones, locations, or rates.
 */
export function revalidateMerchantShippingRates(merchantId: string): void {
  const normalizedMerchantId = normalizeMerchantId(merchantId);
  if (!normalizedMerchantId) {
    return;
  }

  revalidateTag(getMerchantShippingRatesCacheTag(normalizedMerchantId), {
    expire: 0,
  });
  revalidateTag('gigl-schema-shipping-rates', {
    expire: 0,
  });
}
