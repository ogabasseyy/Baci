import { getMerchantByIdentifier } from '@/lib/cached-data';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { WishListPageClient } from './wishlist-client';

export async function WishListContent({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const merchant = await getMerchantByIdentifier(slug);
  if (isStorefrontUnpublished(merchant)) {
    return null;
  }
  const merchantCountry = merchant?.country ?? null;
  const merchantPayoutCurrency = merchant?.payout_currency ?? null;

  return (
    <WishListPageClient
      merchantCountry={merchantCountry}
      merchantPayoutCurrency={merchantPayoutCurrency}
    />
  );
}
