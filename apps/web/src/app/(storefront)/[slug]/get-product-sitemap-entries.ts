import type { PostgrestError } from '@supabase/supabase-js';
import type { MetadataRoute } from 'next';
import { buildProductSeoDecision } from '@/lib/storefront-seo/build-product-seo-decision';
import { isSeoSitemapEligible } from '@/lib/storefront-seo/is-seo-sitemap-eligible';
import { isStorefrontSitemapPublished } from '@/lib/storefront-seo/is-storefront-sitemap-published';
import { toProductIndexingFacts } from '@/lib/storefront-seo/to-product-indexing-facts';
import {
  buildProductSitemapEntry,
  type ProductWithCategory,
} from './build-product-sitemap-entry';
import type { StorefrontSitemapContext } from './sitemap-data';

const SITEMAP_QUERY_PAGE_SIZE = 1000;
// Sitemap spec caps a single file at 50,000 URLs. Leave headroom so the
// products child sitemap stays comfortably under the limit.
const SITEMAP_MAX_PRODUCT_URLS = 45_000;

interface EverPublishedArchivedSitemapRow {
  id: string;
  name: string | null;
  slug: string | null;
  category: string | null;
  canonical_url: string | null;
  images: unknown;
  updated_at: string | null;
  category_slug: string | null;
}

export async function getProductSitemapEntries({
  supabase,
  merchant,
  storeUrl,
}: StorefrontSitemapContext): Promise<MetadataRoute.Sitemap> {
  if (!isStorefrontSitemapPublished(merchant)) {
    return [];
  }

  const products: ProductWithCategory[] = [];
  let from = 0;

  while (products.length < SITEMAP_MAX_PRODUCT_URLS) {
    const remaining = SITEMAP_MAX_PRODUCT_URLS - products.length;
    const pageSize = Math.min(SITEMAP_QUERY_PAGE_SIZE, remaining);
    const { data, error } = (await supabase
      .from('products')
      .select(
        'id, name, slug, category, canonical_url, images, updated_at, category_id, categories:category_id(slug, is_active), product_categories:product_categories(category_id, categories(slug, is_active))'
      )
      .eq('merchant_id', merchant.id)
      .eq('status', 'active')
      .order('category_id', {
        ascending: true,
        referencedTable: 'product_categories',
      })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1)) as {
      data: ProductWithCategory[] | null;
      error: PostgrestError | null;
    };

    if (error) {
      throw error;
    }
    if (!data || data.length === 0) {
      break;
    }

    products.push(...data);
    if (data.length < pageSize) {
      break;
    }
    from += pageSize;
  }

  const entries: MetadataRoute.Sitemap = [];
  const seenUrls = new Set<string>();

  for (const product of products) {
    const entry = buildProductSitemapEntry({ product, storeUrl });
    const decision = buildProductSeoDecision(
      toProductIndexingFacts({
        isStorePublished: merchant.is_published,
        status: 'active',
        slug: product.slug,
        name: product.name,
        canonicalUrl: entry.url,
      })
    );
    if (isSeoSitemapEligible(decision) && !seenUrls.has(entry.url)) {
      seenUrls.add(entry.url);
      entries.push(entry);
    }
  }

  if (
    'rpc' in supabase &&
    typeof supabase.rpc === 'function' &&
    entries.length < SITEMAP_MAX_PRODUCT_URLS
  ) {
    let archivedOffset = 0;
    while (entries.length < SITEMAP_MAX_PRODUCT_URLS) {
      const remaining = SITEMAP_MAX_PRODUCT_URLS - entries.length;
      const pageSize = Math.min(SITEMAP_QUERY_PAGE_SIZE, remaining);
      const { data, error } = (await supabase.rpc(
        'get_storefront_ever_published_archived_sitemap_products',
        {
          p_merchant_id: merchant.id,
          p_limit: pageSize,
          p_offset: archivedOffset,
        }
      )) as {
        data: EverPublishedArchivedSitemapRow[] | null;
        error: PostgrestError | null;
      };
      if (error) {
        throw error;
      }
      if (!data || data.length === 0) {
        break;
      }
      for (const archived of data) {
        const entry = buildProductSitemapEntry({
          product: {
            id: archived.id,
            name: archived.name,
            slug: archived.slug,
            category: archived.category,
            canonical_url: archived.canonical_url,
            images: archived.images,
            updated_at: archived.updated_at,
            categories: archived.category_slug
              ? { slug: archived.category_slug, is_active: true }
              : null,
          },
          storeUrl,
        });
        const decision = buildProductSeoDecision(
          toProductIndexingFacts({
            isStorePublished: merchant.is_published,
            status: 'archived',
            productId: archived.id,
            parentProductId: null,
            hasPublicationHistory: true,
            slug: archived.slug,
            name: archived.name,
            canonicalUrl: entry.url,
          })
        );
        if (isSeoSitemapEligible(decision) && !seenUrls.has(entry.url)) {
          seenUrls.add(entry.url);
          entries.push(entry);
        }
      }
      if (data.length < pageSize) {
        break;
      }
      archivedOffset += pageSize;
    }
  }

  return entries;
}
