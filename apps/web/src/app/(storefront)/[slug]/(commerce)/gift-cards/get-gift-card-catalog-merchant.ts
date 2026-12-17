import { getRequestScopedMerchant } from '@/lib/cached-data';
import { isGiftCardPreviewEnabled } from '@/lib/gift-cards/preview-catalog';
import { isStorefrontUnpublished } from '@/lib/storefront-published';

export async function getGiftCardCatalogMerchant(slug: string) {
  const merchant = await getRequestScopedMerchant(slug);
  return merchant &&
    !isStorefrontUnpublished(merchant) &&
    isGiftCardPreviewEnabled(merchant.slug)
    ? merchant
    : null;
}
