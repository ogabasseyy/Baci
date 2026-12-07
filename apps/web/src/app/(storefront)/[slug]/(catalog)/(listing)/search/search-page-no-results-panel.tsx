import {
  buildProductSearchQuery,
  productRequestSchema,
} from '@baci/shared/lib';
import Link from 'next/link';
import { asRoute } from '@/lib/routes';
import { ProductRequest } from './product-request';

interface SearchPageNoResultsPanelProps {
  allProductsHref: string;
  contactHref: string;
  searchQuery: string;
  hasActiveRefinements?: boolean;
  merchantSlug?: string;
  merchantName?: string;
  heading?: string;
  body?: string;
}

const MAX_DISPLAY_SEARCH_QUERY_LENGTH = 80;
const MAX_INTERPOLATED_HEADING_LENGTH = 160;
const MAX_INTERPOLATED_BODY_LENGTH = 360;

function truncateDisplayText(value: string, maxLength: number): string {
  const chars = Array.from(value);
  if (chars.length <= maxLength) {
    return value;
  }
  return `${chars
    .slice(0, maxLength - 1)
    .join('')
    .trimEnd()}…`;
}

function interpolateSearchQuery(
  template: string,
  displayQuery: string,
  maxLength: number
): string {
  return truncateDisplayText(
    template.replaceAll('{query}', displayQuery),
    maxLength
  );
}

export function SearchPageNoResultsPanel({
  allProductsHref,
  contactHref,
  searchQuery,
  hasActiveRefinements = false,
  merchantSlug,
  merchantName,
  heading,
  body,
}: SearchPageNoResultsPanelProps) {
  // The intake schema bounds queries at 2–120 trimmed chars plus a letter
  // or number, while storefront queries allow 1–200 chars — so gate the
  // form on the schema itself (plus a catalog term) instead of advertising
  // a prefilled value the form or API would reject until edited.
  const hasSearchableQuery =
    buildProductSearchQuery(searchQuery).normalized !== '' &&
    productRequestSchema.shape.query.safeParse(searchQuery).success;
  const isOgabassey = merchantSlug?.trim().toLowerCase() === 'ogabassey';
  const trimmedMerchantName = merchantName?.trim();
  const displayQuery = truncateDisplayText(
    searchQuery.trim(),
    MAX_DISPLAY_SEARCH_QUERY_LENGTH
  );
  const resolvedHeading = heading?.trim()
    ? interpolateSearchQuery(
        heading.trim(),
        displayQuery,
        MAX_INTERPOLATED_HEADING_LENGTH
      )
    : isOgabassey
      ? `We didn't spot “${displayQuery}” in stock right now`
      : `We couldn't find “${displayQuery}” right now`;
  const resolvedBody = body?.trim()
    ? interpolateSearchQuery(
        body.trim(),
        displayQuery,
        MAX_INTERPOLATED_BODY_LENGTH
      )
    : isOgabassey
      ? hasActiveRefinements
        ? 'Try clearing a filter, browse ready-to-ship phones and laptops, or reach out to swap or source a device.'
        : 'Send a quick sourcing request below so our team can check stock, or browse ready-to-ship gadgets and trade in with Ogabassey Swap.'
      : trimmedMerchantName
        ? `Try a different keyword or filter, browse all products from ${trimmedMerchantName}, or contact support and we will help you find it.`
        : 'Try a different keyword or filter, browse all products, or contact support and we will help you find it.';

  return (
    <div className="oga-index-empty mt-10 rounded-3xl border border-store-background-text/10 bg-store-background px-6 py-16 text-center shadow-sm">
      <h2 className="text-xl font-semibold text-store-background-text">
        {resolvedHeading}
      </h2>
      <p className="mt-2 text-sm text-store-background-text/55">
        {resolvedBody}
      </p>
      {merchantSlug && !hasActiveRefinements && hasSearchableQuery && (
        <ProductRequest
          key={searchQuery}
          query={searchQuery}
          merchantSlug={merchantSlug}
        />
      )}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <Link
          href={asRoute(allProductsHref)}
          prefetch={false}
          className="rounded-md bg-store-primary px-4 py-2 text-sm font-semibold text-store-primary-text transition hover:opacity-90"
        >
          View all products
        </Link>
        <Link
          href={asRoute(contactHref)}
          prefetch={false}
          className="rounded-md border border-store-background-text/15 px-4 py-2 text-sm font-semibold text-store-background-text transition hover:border-store-primary hover:text-store-primary"
        >
          Contact support
        </Link>
      </div>
    </div>
  );
}
