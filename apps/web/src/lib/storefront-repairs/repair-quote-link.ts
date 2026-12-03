export function repairQuoteAnchor(quoteId: string): string {
  return `repair-${quoteId}`;
}

export function buildRepairQuoteFeedLink(
  baseUrl: string,
  deviceSlug: string,
  quoteId: string,
  source: 'agent' | 'facebook'
): string {
  const origin = baseUrl.replace(/\/+$/, '');
  const query = `utm_source=${source}&utm_medium=feed&utm_campaign=repairs_catalog`;
  // Browsers percent-decode the fragment before looking up the card's DOM ID.
  const anchor = encodeURIComponent(repairQuoteAnchor(quoteId));
  return `${origin}/repairs/${encodeURIComponent(deviceSlug)}?${query}#${anchor}`;
}
