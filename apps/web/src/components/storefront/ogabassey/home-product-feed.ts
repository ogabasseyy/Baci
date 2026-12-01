import { prioritizeSmartphoneProducts } from '@baci/shared/storefront/prioritize-smartphone-products';
import type { CurrencyConfig } from '@/lib/currency';
import type { Product as StorefrontProduct } from '@/lib/products';
import { stripHtmlTags } from '@/lib/sanitize-core';
import {
  OGABASSEY_HOME_PRODUCT_DESCRIPTION_TEASER_LIMIT,
  OGABASSEY_HOME_PRODUCT_FEED_LIMIT,
} from './config/products';
import {
  DEFAULT_HOME_FEED_CURRENCY,
  mapHomeProductCards,
} from './map-home-product-card';
import type { Product as OgabasseyProduct } from './types';

const PRICE_QUESTION_PATTERN = /What is the .*? Price in Nigeria\??/i;

// Home cards render at most a 60-char teaser (ProductGridItemChrome), so the
// full PDP description must not cross the server->client boundary — it is the
// single largest contributor to the home RSC flight payload.
const buildDescriptionTeaser = (description?: string | null): string => {
  return stripHtmlTags(description ?? '')
    .replace(PRICE_QUESTION_PATTERN, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, OGABASSEY_HOME_PRODUCT_DESCRIPTION_TEASER_LIMIT);
};

interface MapOgabasseyProductsOptions {
  /**
   * 'teaser' (default) truncates descriptions for feeds that cross the
   * server->client boundary. Use 'full' for server-only consumers (launch
   * carousel/JSON-LD) where truncation would alter schema markup, and 'omit'
   * for slim homepage grid cards that never render descriptions.
   */
  descriptionMode?: 'teaser' | 'full' | 'omit';
  /**
   * Whether to serialize multi-image gallery arrays (`images` and
   * `image_payloads`). Defaults to `true` for listing/detail callers; the
   * homepage feed passes `false` because homepage cards only render
   * the primary `image` + `image_alt` and have no color-swatch image switching.
   */
  includeGalleryImages?: boolean;
}

export function mapStorefrontProductsToOgabasseyProducts(
  storefrontProducts: StorefrontProduct[],
  currency: CurrencyConfig = DEFAULT_HOME_FEED_CURRENCY,
  {
    descriptionMode = 'teaser',
    includeGalleryImages = true,
  }: MapOgabasseyProductsOptions = {}
): OgabasseyProduct[] {
  const formatDescription =
    descriptionMode === 'omit'
      ? undefined
      : descriptionMode === 'full'
        ? (description?: string | null) =>
            description === null ? undefined : description
        : buildDescriptionTeaser;

  return mapHomeProductCards(storefrontProducts, currency, {
    formatDescription,
    includeGalleryImages,
  });
}

export function createOgabasseyHomeProductFeed(
  storefrontProducts: StorefrontProduct[],
  currency: CurrencyConfig = DEFAULT_HOME_FEED_CURRENCY
): OgabasseyProduct[] {
  return mapStorefrontProductsToOgabasseyProducts(
    prioritizeSmartphoneProducts(storefrontProducts).slice(
      0,
      OGABASSEY_HOME_PRODUCT_FEED_LIMIT
    ),
    currency,
    { descriptionMode: 'omit', includeGalleryImages: false }
  );
}
