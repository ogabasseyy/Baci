import { Wrench } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { repairsPageStyles } from '@/components/storefront/ogabassey/pages/repairs-page-styles';
import {
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { buildStorefrontMetadataTitle } from '@/lib/storefront-metadata-title';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import {
  isDomainIdentifier,
  isValidMerchantIdentifier,
} from '@/lib/validation';
import { RepairStatusLookup } from './repair-status-lookup';

interface RepairStatusPageProps {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ ticket?: string | string[] }>;
}

// Slug is validated BEFORE it reaches the `'use cache'` merchant lookups so
// bot-supplied garbage never pollutes the cache keys (repo slug-safety pattern).
async function getStatusMerchant(slug: string) {
  if (!isValidMerchantIdentifier(slug)) {
    return null;
  }
  const key = slug.toLowerCase();
  return isDomainIdentifier(slug)
    ? await getCachedMerchantByDomain(key)
    : await getCachedMerchant(key);
}

export async function generateMetadata({
  params,
}: RepairStatusPageProps): Promise<Metadata> {
  const { slug } = await params;
  const merchant = await getStatusMerchant(slug);
  if (!merchant) {
    return { title: 'Store Not Found' };
  }

  return {
    title: buildStorefrontMetadataTitle({
      title: `Repair Status - ${merchant.business_name}`,
      fallback: 'Repair Status',
    }).metadataTitle,
    description: `Check the status of your repair with ${merchant.business_name} using your ticket number and email.`,
    robots: { index: false, follow: false },
  };
}

export default async function RepairStatusPage({
  params,
  searchParams,
}: RepairStatusPageProps) {
  const { slug } = await params;
  const query = searchParams ? await searchParams : {};
  const initialTicket =
    typeof query.ticket === 'string' && /^\d{1,10}$/.test(query.ticket)
      ? query.ticket
      : undefined;
  const merchant = await getStatusMerchant(slug);
  if (!merchant) {
    notFound();
  }

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  return (
    <div className="ogabassey-repairs-surface min-h-[70vh] px-4 pt-9 pb-20 sm:px-6 sm:pt-14">
      <style href="ogabassey-repairs-design" precedence="default">
        {repairsPageStyles}
      </style>
      <div className="mx-auto max-w-xl">
        <div className="mb-6">
          <span className="mb-4 inline-flex size-12 items-center justify-center rounded-xl bg-store-background">
            <Wrench size={22} aria-hidden="true" />
          </span>
          <h1 className="mb-3 font-bold text-3xl sm:text-5xl">
            Check your repair status
          </h1>
          <p className="text-store-background-text/70">
            Enter your ticket number and the email you used to book to see the
            latest on your repair with {merchant.business_name}.
          </p>
        </div>
        <div className="rounded-3xl border border-store-border bg-store-background p-5 sm:p-8">
          {/* Pass the URL slug straight through: the lookup route resolves it
              (subdomain or custom domain) exactly as this page did. */}
          <RepairStatusLookup
            initialTicket={initialTicket}
            slug={slug.toLowerCase()}
          />
        </div>
      </div>
    </div>
  );
}
