import '@/app/(storefront)/storefront-cart-empty.css';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { CartLoadingShell } from '@/components/storefront/ogabassey/pages/cart-loading-shell';
import { CartPageWrapper } from '@/components/storefront/ogabassey/pages/cart-page-wrapper';
import {
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { isDomainIdentifier } from '@/lib/validation';

export const metadata: Metadata = {
  title: 'Cart',
  description: 'Review your private cart before checkout.',
  robots: { index: false, follow: false },
};

export default function CartPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  return (
    <Suspense fallback={<CartLoadingShell />}>
      <ResolvedCartPage params={params} />
    </Suspense>
  );
}

export async function ResolvedCartPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  const merchant = isDomainIdentifier(slug)
    ? await getCachedMerchantByDomain(slug)
    : await getCachedMerchant(slug);

  if (!merchant) {
    notFound();
  }

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  const vatEnabled = merchant.vat_registration_status === 'registered';
  const vatRate = merchant.vat_rate ?? 7.5;

  return (
    <Suspense fallback={<CartLoadingShell />}>
      <CartPageWrapper
        merchantId={merchant.id}
        merchantSlug={merchant.slug}
        vatEnabled={vatEnabled}
        vatRate={vatRate}
      />
    </Suspense>
  );
}
