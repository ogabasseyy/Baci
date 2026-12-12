import {
  createSitemapResponse,
  getCommercialSupportSitemapEntries,
  type StorefrontSitemapContext,
} from './sitemap-data';

export async function createCommercialSitemapResponse(
  sitemapContext: StorefrontSitemapContext
): Promise<Response> {
  let degraded = false;
  const entries = await getCommercialSupportSitemapEntries(
    sitemapContext,
    () => {
      degraded = true;
    }
  );
  const response = createSitemapResponse(entries, sitemapContext.merchant.id);
  // Still serve price guides, but let the next request retry the manifest.
  if (degraded) {
    response.headers.set('cache-control', 'no-store');
    response.headers.set('cdn-cache-control', 'no-store');
    response.headers.set('vercel-cdn-cache-control', 'no-store');
  }
  return response;
}
