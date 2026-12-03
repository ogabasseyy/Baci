import { SavedPage } from '@/components/storefront/ogabassey/pages/saved-page';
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

  if (merchant?.slug === 'ogabassey') {
    return (
      <SavedPage
        accountWishlist={
          <WishListPageClient
            embedded
            merchantCountry={merchantCountry}
            merchantPayoutCurrency={merchantPayoutCurrency}
          />
        }
      />
    );
  }

  return (
    <WishListPageClient
      merchantCountry={merchantCountry}
      merchantPayoutCurrency={merchantPayoutCurrency}
    />
  );
}
