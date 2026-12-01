import {
  deriveProductImageData,
  getImagePayloadAlt,
  getImagePayloadUrl,
} from '@baci/shared/lib/product-image-alt';
import {
  COMPACT_OPTIONS,
  type CurrencyConfig,
  formatCurrencyWithConfig,
} from '@/lib/currency';
import type { Product as OgabasseyProduct } from './types';

type ConditionLabel = 'New' | 'Used' | 'Open Box' | 'New & Used';

const CONDITION_LABELS: Record<string, ConditionLabel> = {
  open_box: 'Open Box',
  new: 'New',
  used: 'Used',
};

/**
 * Platform-default currency for the home product feed — Baci's home market
 * (NGN) — used whenever a caller doesn't have a merchant-resolved currency to
 * hand (e.g. template preview mocks). Multi-tenant callers should pass the
 * merchant's resolved `CurrencyConfig` from `resolveMerchantCurrencyConfig`
 * instead of relying on this fallback.
 */
export const DEFAULT_HOME_FEED_CURRENCY: CurrencyConfig = {
  code: 'NGN',
  symbol: '₦',
  locale: 'en-NG',
};

export interface HomeProductCardSource {
  id: string | number;
  slug?: string;
  name: string;
  price: number;
  image?: string;
  images?: readonly unknown[] | null;
  description?: string | null;
  rating?: number | null;
  category?: string | null;
  category_id?: string | null;
  category_slug?: string | null;
  categories?:
    | { id?: string; name?: string; slug?: string }
    | { id?: string; name?: string; slug?: string }[]
    | null;
  condition?: string | null;
  has_condition_offers?: boolean | null;
  has_variants?: boolean | null;
  variant_model?: string | null;
  brand?: string | null;
  colors?: string[] | { name: string; value: string }[] | null;
  color?: string | null;
  storage_options?: string[] | null;
}

export interface MapHomeProductCardsOptions {
  formatDescription?: (description?: string | null) => string | undefined;
  includeGalleryImages?: boolean;
}

const mapCondition = (condition?: string | null): ConditionLabel => {
  return CONDITION_LABELS[condition || ''] || 'New';
};

// getMatchingImagePayloadAlt only ever reads url+alt pairs with a non-blank
// alt, so alt-less entries and extra payload fields are dead weight in the
// serialized feed.
const slimImagePayloads = (
  imagePayloads: readonly unknown[]
): { url: string; alt: string }[] => {
  return imagePayloads
    .map((payload) => ({
      url: getImagePayloadUrl(payload),
      alt: getImagePayloadAlt(payload),
    }))
    .filter((payload) => payload.url !== '' && payload.alt !== '');
};

function resolveColors(product: HomeProductCardSource) {
  if (product.colors && product.colors.length > 0) {
    return product.colors;
  }
  if (typeof product.color === 'string' && product.color.trim()) {
    const legacyColors = product.color
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    return legacyColors.length > 0 ? legacyColors : undefined;
  }
  return undefined;
}

/**
 * Pure card mapper shared by the server home-feed builder and the client
 * Load-More fetcher so `sanitize-core` stays out of the client grid chunk.
 */
export function mapHomeProductCards(
  sourceProducts: readonly HomeProductCardSource[],
  currency: CurrencyConfig = DEFAULT_HOME_FEED_CURRENCY,
  {
    formatDescription,
    includeGalleryImages = true,
  }: MapHomeProductCardsOptions = {}
): OgabasseyProduct[] {
  return sourceProducts.map((product) => {
    const { image, imageAlt, imagePayloads, images } = deriveProductImageData({
      image: product.image ?? '',
      images: (product.images ?? []) as Parameters<
        typeof deriveProductImageData
      >[0]['images'],
    });

    const category = Array.isArray(product.categories)
      ? product.categories[0]
      : product.categories;
    const categorySlug = category?.slug || product.category_slug || undefined;
    const condition: ConditionLabel = product.has_condition_offers
      ? 'New & Used'
      : mapCondition(product.condition);
    const colors = resolveColors(product);
    const hasColorSwatches = Boolean(colors && colors.length > 1);
    const retainGalleryImages = includeGalleryImages || hasColorSwatches;
    const altImagePayloads = retainGalleryImages
      ? slimImagePayloads(imagePayloads)
      : [];
    const primaryStorage = product.storage_options?.[0];
    const mappedDescription = formatDescription
      ? formatDescription(product.description)
      : undefined;

    return {
      id: product.id,
      slug: product.slug,
      name: product.name,
      price: formatCurrencyWithConfig(product.price, currency, COMPACT_OPTIONS),
      rawPrice: product.price,
      image,
      ...(imageAlt ? { image_alt: imageAlt } : {}),
      ...(retainGalleryImages && altImagePayloads.length > 0
        ? { image_payloads: altImagePayloads }
        : {}),
      ...(mappedDescription !== undefined
        ? { description: mappedDescription }
        : {}),
      ...(typeof product.rating === 'number' &&
      Number.isFinite(product.rating) &&
      product.rating > 0
        ? { rating: product.rating }
        : {}),
      category: category?.name || product.category || 'General',
      ...(product.category_id ? { category_id: product.category_id } : {}),
      ...(categorySlug ? { categorySlug } : {}),
      condition,
      // The deferred home-card chrome uses this flag to route mixed-condition
      // products to PDP option selection instead of ambiguous quick-add.
      ...(product.has_condition_offers ? { has_condition_offers: true } : {}),
      ...(typeof product.has_variants === 'boolean'
        ? { has_variants: product.has_variants }
        : {}),
      ...(product.variant_model
        ? { variant_model: product.variant_model }
        : {}),
      ...(product.brand ? { brand: product.brand } : {}),
      ...(colors ? { colors } : {}),
      ...(primaryStorage ? { storage: primaryStorage } : {}),
      ...(retainGalleryImages ? { images } : {}),
    };
  });
}
