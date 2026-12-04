import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { BnplLauncher } from '@/components/storefront/ogabassey/pages/bnpl-launcher';
import styles from '@/components/storefront/ogabassey/pages/checkout/components/payment-handoff.module.css';
import {
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { isDomainIdentifier } from '@/lib/validation';

export const metadata: Metadata = {
  title: 'BNPL Checkout',
  description: 'Complete your private buy-now-pay-later checkout securely.',
  robots: { index: false, follow: false },
};

function BnplCheckoutFallback() {
  return (
    <div
      role="status"
      aria-label="Loading BNPL checkout"
      className={styles.screen}
    >
      <div className={styles.panel}>
        <div aria-hidden="true" className={styles.progressIcon}>
          <div className="absolute inset-0 rounded-full border-4 border-store-background-text/10" />
          <div className="absolute inset-0 motion-safe:animate-spin rounded-full border-4 border-store-primary border-t-transparent" />
        </div>
        <h1 className={styles.title}>Secure Checkout</h1>
        <p className={styles.muted}>Launching payment gateway...</p>
      </div>
    </div>
  );
}

export default async function BnplCheckoutPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  // Verify merchant exists
  const merchant = isDomainIdentifier(slug)
    ? await getCachedMerchantByDomain(slug)
    : await getCachedMerchant(slug);

  if (!merchant) {
    notFound();
  }

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  return (
    <Suspense fallback={<BnplCheckoutFallback />}>
      <BnplLauncher merchantSlug={slug} />
    </Suspense>
  );
}
