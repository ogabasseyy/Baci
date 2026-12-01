import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { OgabasseyV2MemberStatus } from '@/components/storefront/ogabassey/pages/member-status';
import {
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import {
  isDomainIdentifier,
  isValidMerchantIdentifier,
} from '@/lib/validation';

export const metadata: Metadata = {
  title: 'Member Status',
  description: 'Check your membership tier and benefits',
  robots: { index: false, follow: false },
};

export default async function MemberStatusPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  // Validate identifier
  if (!isValidMerchantIdentifier(slug)) {
    notFound();
  }

  // Get merchant data handling both slugs and domains
  const lookupKey = slug.toLowerCase();
  const merchant = isDomainIdentifier(slug)
    ? await getCachedMerchantByDomain(lookupKey)
    : await getCachedMerchant(lookupKey);

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  if (merchant?.template_id !== 'ogabassey') {
    notFound();
  }

  return <OgabasseyV2MemberStatus />;
}
