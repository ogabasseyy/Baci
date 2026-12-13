import {
  type CachedMerchant,
  getCachedCategoryPageData,
} from '@/lib/cached-data';
import {
  buildCategoryMarkdown,
  notFoundMarkdownResponse,
} from '@/lib/llms-markdown';
import type { StorefrontMarkdownResponder } from './storefront-markdown-responder';

export async function serveCategoryMarkdown(
  merchant: CachedMerchant,
  slug: string,
  origin: string,
  canonicalBaseUrl: string,
  category: string,
  storefrontMarkdown: StorefrontMarkdownResponder
) {
  const data = await getCachedCategoryPageData(merchant.id, category, slug);
  if (!data || !Array.isArray(data.products) || data.products.length === 0) {
    return notFoundMarkdownResponse(
      '# Not Found\n\nThe requested page could not be found.\n',
      { noStore: true }
    );
  }
  return storefrontMarkdown(
    buildCategoryMarkdown(merchant, origin, category, data),
    `${canonicalBaseUrl}/${category}`
  );
}
