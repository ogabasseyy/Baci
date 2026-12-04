import { repairQuoteAnchor } from './repair-quote-anchor';

export function buildRepairQuoteFeedLink(
  baseUrl: string,
  deviceSlug: string,
  quoteId: string,
  source: 'agent' | 'facebook'
): string {
  const origin = baseUrl.replace(/\/+$/, '');
  // Keep a distinct page URL for catalog crawlers that discard fragments.
  const query = `utm_source=${source}&utm_medium=feed&utm_campaign=repairs_catalog&quote=${encodeURIComponent(quoteId)}`;
  // Browsers percent-decode the fragment before looking up the card's DOM ID.
  const anchor = encodeURIComponent(repairQuoteAnchor(quoteId));
  return `${origin}/repairs/${encodeURIComponent(deviceSlug)}?${query}#${anchor}`;
}
