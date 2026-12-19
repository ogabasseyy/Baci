import type { SupabaseClient } from '@supabase/supabase-js';
import { cacheLife, cacheTag } from 'next/cache';
import { getEligibleConditionOffers } from '@/lib/eligible-condition-offers';
import type { ProductKeySpecs } from '@/lib/products';
import { createAnonClient } from '@/lib/supabase/anon';
import type { ImageManifestMap } from '../google-merchant/feed-builder';
import { fetchActiveFeedOffers } from '../google-merchant/fetch-active-feed-offers';
import { fetchVerifiedOpenAIImageManifest } from './feed-image-manifest';
import { hydrateOpenAIFeedProductsWithReviewSignals } from './feed-review-signals';
import { hydrateOpenAIFeedSerializedInventory } from './hydrate-openai-feed-serialized-inventory';

const OPENAI_FEED_PRODUCTS_PAGE_SIZE = 1000;
const MAX_OPENAI_FEED_PRODUCTS = 10_000;
const OPENAI_FEED_PRODUCTS_SELECT = `id, name, description, status, slug, canonical_url, price, compare_at_price, images,
       brand, gtin, mpn, sku, stock, stock_quantity, manage_stock, has_variants, inventory_tracking_policy, condition, has_condition_offers, google_product_category, category,
       weight_value, weight_unit, created_at, updated_at,
       product_key_specs(chipset, ram_gb, screen_size_inches, main_camera_mp),
       categories:category_id(name, slug),
       product_categories(categories(name, slug)),
       variants:product_variants!product_variants_product_id_fkey(id, attributes, condition, price_override, stock_quantity, sku, primary_image, inventory_tracking_policy, is_inventory_anchor)`;

export interface OpenAIFeedVariant {
  id: string;
  attributes: Record<string, string>;
  condition?: string | null;
  price_override?: number;
  stock_quantity?: number;
  sku?: string;
  primary_image?: string;
  is_inventory_anchor?: boolean | null;
  inventory_tracking_policy?: string | null;
  effective_policy?: string | null;
  available_units?: number | null;
}

export interface OpenAIFeedProduct {
  id: string;
  name: string;
  description: string;
  product_key_specs?: Pick<
    ProductKeySpecs,
    'chipset' | 'ram_gb' | 'screen_size_inches' | 'main_camera_mp'
  > | null;
  status?: string | null;
  slug?: string;
  canonical_url?: string | null;
  price: number;
  compare_at_price?: number;
  images?: string[] | Array<{ url: string; alt?: string }>;
  brand?: string;
  gtin?: string;
  mpn?: string;
  sku?: string;
  stock: number;
  stock_quantity?: number;
  manage_stock?: boolean | null;
  has_variants?: boolean | null;
  inventory_tracking_policy?: string | null;
  effective_policy?: string | null;
  available_units?: number | null;
  condition?: 'new' | 'used' | 'refurbished';
  has_condition_offers?: boolean | null;
  offers?: Array<{ images?: unknown }>;
  google_product_category?: string;
  category?: string;
  category_slug?: string | null;
  average_rating?: number | null;
  review_count?: number | null;
  categories?: { name?: string | null; slug?: string | null } | null;
  weight_value?: number;
  weight_unit?: 'kg' | 'lb' | 'g' | 'oz';
  created_at?: string | null;
  updated_at?: string;
  variants?: OpenAIFeedVariant[];
}

interface RawOpenAIFeedProductRow extends OpenAIFeedProduct {
  product_categories?: Array<{
    categories?: { name?: string | null; slug?: string | null } | null;
  }> | null;
}

export interface OpenAIFeedData {
  imageManifest?: ImageManifestMap;
  products: OpenAIFeedProduct[];
}

interface OpenAIFeedProductCursor {
  createdAt: string;
  id: string;
}

function getOpenAIFeedCursor(
  page: OpenAIFeedProduct[]
): OpenAIFeedProductCursor | null {
  for (let index = page.length - 1; index >= 0; index -= 1) {
    const row = page[index];
    if (row?.created_at) {
      return {
        createdAt: row.created_at,
        id: row.id,
      };
    }
  }

  return null;
}

function getJoinedCategory(
  product: RawOpenAIFeedProductRow
): { name?: string | null; slug?: string | null } | null {
  return (
    product.categories ?? product.product_categories?.[0]?.categories ?? null
  );
}

function normalizeOpenAIFeedProducts(
  products: RawOpenAIFeedProductRow[]
): OpenAIFeedProduct[] {
  return products.map((product) => {
    const { product_categories: _productCategories, ...rest } = product;
    const joinedCategory = getJoinedCategory(product);
    const selectableVariants = rest.variants?.filter(
      (variant) => variant.is_inventory_anchor !== true
    );

    return {
      ...rest,
      ...(selectableVariants !== undefined
        ? { variants: selectableVariants }
        : {}),
      categories: joinedCategory ?? null,
      category_slug: joinedCategory?.slug ?? null,
      category: rest.category ?? joinedCategory?.name ?? undefined,
    };
  });
}

async function fetchActiveOpenAIFeedProducts(
  supabase: SupabaseClient,
  merchantId: string
): Promise<OpenAIFeedProduct[]> {
  const products: OpenAIFeedProduct[] = [];
  let cursor: OpenAIFeedProductCursor | null = null;
  let readNullCreatedAtRows = false;
  let nullCreatedAtCursorId: string | null = null;

  while (true) {
    let query = supabase
      .from('products')
      .select(OPENAI_FEED_PRODUCTS_SELECT)
      .eq('merchant_id', merchantId)
      .eq('status', 'active');

    if (readNullCreatedAtRows) {
      query = query.is('created_at', null);

      if (nullCreatedAtCursorId) {
        query = query.gt('id', nullCreatedAtCursorId);
      }
    } else {
      query = query.not('created_at', 'is', null);
    }

    if (!readNullCreatedAtRows && cursor) {
      query = query.or(
        `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.gt.${cursor.id})`
      );
    }

    const { data, error } = await (readNullCreatedAtRows
      ? query
          .order('id', { ascending: true })
          .limit(OPENAI_FEED_PRODUCTS_PAGE_SIZE)
      : query
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .limit(OPENAI_FEED_PRODUCTS_PAGE_SIZE));

    if (error) {
      console.error('DB_PRODUCTS_ERROR:', {
        cursor,
        error,
        merchantId,
        readNullCreatedAtRows,
      });
      throw new Error('Failed to fetch products');
    }

    const page = normalizeOpenAIFeedProducts(
      (data || []) as RawOpenAIFeedProductRow[]
    );
    const remaining = MAX_OPENAI_FEED_PRODUCTS - products.length;
    products.push(...page.slice(0, remaining));

    if (products.length >= MAX_OPENAI_FEED_PRODUCTS) {
      break;
    }

    if (page.length < OPENAI_FEED_PRODUCTS_PAGE_SIZE) {
      if (!readNullCreatedAtRows) {
        readNullCreatedAtRows = true;
        nullCreatedAtCursorId = null;
        continue;
      }
      break;
    }

    if (readNullCreatedAtRows) {
      const lastNullCreatedAtProduct = page.at(-1);
      if (!lastNullCreatedAtProduct?.id) {
        break;
      }

      nullCreatedAtCursorId = lastNullCreatedAtProduct.id;
      continue;
    }

    const nextCursor = getOpenAIFeedCursor(page);
    if (!nextCursor) {
      console.warn('DB_PRODUCTS_CURSOR_WARNING:', { merchantId });
      break;
    }

    cursor = nextCursor;
  }

  return products;
}

/**
 * Cached data fetcher for OpenAI product feed (`createAnonClient()` avoids request context).
 */
export async function getCachedOpenAIFeedData(
  merchantId: string,
  includeReviewSignals = false
): Promise<OpenAIFeedData> {
  'use cache';
  cacheLife('products');
  cacheTag('openai-product-feed', 'products', `merchant-feed-${merchantId}`);
  if (includeReviewSignals) {
    cacheTag(`merchant-feed-review-signals-${merchantId}`);
  }

  const supabase = createAnonClient();
  const products = await fetchActiveOpenAIFeedProducts(supabase, merchantId);
  await hydrateOpenAIFeedSerializedInventory(supabase, merchantId, products);
  const offerProductIds = products
    .filter((product) => product.has_condition_offers)
    .map((product) => product.id);
  if (offerProductIds.length > 0) {
    type FeedOfferRow = Awaited<
      ReturnType<typeof fetchActiveFeedOffers>
    >[number];
    const rowsByProduct = new Map<string, FeedOfferRow[]>();
    const productsById = new Map(
      products.map((product) => [product.id, product])
    );
    for (const offer of await fetchActiveFeedOffers(
      supabase,
      offerProductIds
    )) {
      if (!productsById.has(offer.product_id)) continue;
      const list = rowsByProduct.get(offer.product_id) ?? [];
      list.push(offer);
      rowsByProduct.set(offer.product_id, list);
    }
    for (const product of products) {
      const eligible = getEligibleConditionOffers(
        rowsByProduct.get(product.id),
        product.condition
      );
      if (eligible.length > 0) {
        product.offers = eligible.map((offer) => ({ images: offer.images }));
      }
    }
  }
  const productIds = products.map((product) => product.id);
  const imageManifest = await fetchVerifiedOpenAIImageManifest(
    supabase,
    merchantId,
    productIds
  );

  return {
    imageManifest,
    products: includeReviewSignals
      ? await hydrateOpenAIFeedProductsWithReviewSignals(
          supabase,
          merchantId,
          products
        )
      : products,
  };
}
