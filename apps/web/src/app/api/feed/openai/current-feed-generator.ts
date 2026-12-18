import { toGoogleListingCondition } from '@baci/shared/lib/product-condition';
import { collectOfferClaimedImageUrls } from '@/lib/collect-offer-claimed-image-urls';
import { getStorefrontVariantAgentAvailability } from '@/lib/get-storefront-variant-agent-availability';
import {
  resolveGmcAdditionalImages,
  resolveGmcPrimaryImage,
} from '@/lib/gmc-feed-images';
import { isOfferClaimedImage } from '@/lib/is-offer-claimed-image';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { stripHtmlTags } from '@/lib/sanitize-core';
import {
  coerceStorefrontManageStock,
  getStorefrontAgentAvailability,
} from '@/lib/storefront-agent-availability';
import { buildAgentProductUrl } from '@/lib/storefront-agent-urls';
import { normalizeSeoCurrencyPrice } from '@/lib/storefront-currency-price';
import type { ImageManifestMap } from '../google-merchant/feed-builder';
import { PRODUCT_DESCRIPTION_MAX_LENGTH } from './feed-constants';
import type { OpenAIFeedVariant } from './feed-data';
import type {
  CurrentOpenAIFeedItem,
  Merchant,
  Product,
  ProductCondition,
} from './feed-types';

function isString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function normalizeFeedPrice(price: number, currency: string): number {
  return normalizeSeoCurrencyPrice(price, currency);
}

function resolveOpenAIFeedCondition(
  variantCondition?: string | null,
  productCondition?: string | null
): ProductCondition {
  return (
    toGoogleListingCondition(variantCondition) ??
    toGoogleListingCondition(productCondition) ??
    'new'
  );
}

function getOpenAIFeedImageUrls(
  product: Product,
  imageManifest: ImageManifestMap
): string[] {
  // Product rows use product-level imagery only: variant-scoped rows
  // belong to another SKU and must not leak into the parent row.
  const manifestEntries = (imageManifest[product.id] || []).filter(
    (entry) => !entry.variant_id
  );
  const offerClaimedImageUrls = collectOfferClaimedImageUrls(product.offers);
  const manifestPrimaryImage = resolveGmcPrimaryImage(
    manifestEntries,
    offerClaimedImageUrls
  );
  if (manifestPrimaryImage) {
    return [
      manifestPrimaryImage,
      ...resolveGmcAdditionalImages(
        manifestEntries,
        offerClaimedImageUrls
      ).filter((url) => url !== manifestPrimaryImage),
    ];
  }

  // The raw product-images fallback must honor the same exclusion:
  // when an offer claims the manifest primary, it is usually the same
  // URL the product row would otherwise restore here.
  return (
    product.images
      ?.map((image) => (typeof image === 'string' ? image : image.url))
      .filter(isString)
      .filter(
        (url) =>
          !isOfferClaimedImage(
            { source_url: url, verified_url: url },
            offerClaimedImageUrls,
            manifestEntries
          )
      ) || []
  );
}

function getCurrentFeedCategoryValue(product: Product): string {
  return product.category || product.google_product_category || 'Products';
}

function buildCurrentFeedVariantTitle(
  product: Product,
  variant: OpenAIFeedVariant
): string {
  const titleParts = [product.name];
  const color = variant.attributes?.color || variant.attributes?.Color;
  const size = variant.attributes?.size || variant.attributes?.Size;
  const storage = variant.attributes?.storage || variant.attributes?.Storage;

  if (color) titleParts.push(color);
  if (size) titleParts.push(size);
  if (storage) titleParts.push(storage);

  return titleParts.join(' - ');
}

function buildCurrentFeedVariants(
  product: Product,
  url: string,
  currency: string,
  productAvailability: ReturnType<typeof getStorefrontAgentAvailability>
): CurrentOpenAIFeedItem['variants'] {
  if (!product.variants?.length) {
    const amount = normalizeFeedPrice(product.price, currency);
    const listAmount =
      product.compare_at_price && product.compare_at_price > product.price
        ? normalizeFeedPrice(product.compare_at_price, currency)
        : undefined;
    return [
      {
        id: product.sku || product.id,
        title: product.name,
        url,
        price: { amount, currency },
        list_price:
          listAmount && listAmount > amount
            ? { amount: listAmount, currency }
            : undefined,
        availability: {
          available: productAvailability.is_purchasable,
          status: productAvailability.availability,
          quantity: productAvailability.quantity_available,
        },
        condition: [resolveOpenAIFeedCondition(undefined, product.condition)],
        categories: [
          {
            value: getCurrentFeedCategoryValue(product),
            taxonomy: 'merchant',
          },
        ],
      },
    ];
  }

  return product.variants.flatMap((variant) => {
    const rawPrice = variant.price_override ?? product.price;
    if (rawPrice <= 0) {
      return [];
    }

    const price = normalizeFeedPrice(rawPrice, currency);
    const listAmount =
      product.compare_at_price && product.compare_at_price > rawPrice
        ? normalizeFeedPrice(product.compare_at_price, currency)
        : undefined;

    const availability = getStorefrontVariantAgentAvailability(
      {
        status: product.status,
        manage_stock: coerceStorefrontManageStock(product.manage_stock),
        stock: product.stock,
        stock_quantity: product.stock_quantity,
        inventory_tracking_policy: product.inventory_tracking_policy,
        effective_policy: product.effective_policy,
        available_units: product.available_units,
      },
      variant
    );

    return [
      {
        id: variant.sku || variant.id,
        title: buildCurrentFeedVariantTitle(product, variant),
        url,
        price: { amount: price, currency },
        list_price:
          listAmount && listAmount > price
            ? { amount: listAmount, currency }
            : undefined,
        availability: {
          available: availability.is_purchasable,
          status: availability.availability,
          quantity: availability.quantity_available,
        },
        condition: [
          resolveOpenAIFeedCondition(variant.condition, product.condition),
        ],
        categories: [
          {
            value: getCurrentFeedCategoryValue(product),
            taxonomy: 'merchant',
          },
        ],
      },
    ];
  });
}

function hasCurrentFeedOffer(product: Product): boolean {
  if (product.variants?.length) {
    return product.variants.some(
      (variant) => (variant.price_override ?? product.price) > 0
    );
  }

  return product.price > 0;
}

export function generateCurrentOpenAIProductFeed(
  products: Product[],
  merchant: Merchant,
  baseUrl: string,
  imageManifest: ImageManifestMap = {}
): string[] {
  const currency = resolveMerchantCurrencyConfig(merchant).code;

  const inStockLines: string[] = [];
  const outOfStockLines: string[] = [];

  for (const product of products) {
    if (!product.name || product.name.trim().length === 0) {
      continue;
    }

    if (!hasCurrentFeedOffer(product)) {
      continue;
    }

    const url = buildAgentProductUrl({ baseUrl, product });
    const availability = getStorefrontAgentAvailability({
      status: product.status,
      manage_stock: coerceStorefrontManageStock(product.manage_stock),
      stock: product.stock,
      stock_quantity: product.stock_quantity,
      inventory_tracking_policy: product.inventory_tracking_policy,
      effective_policy: product.effective_policy,
      available_units: product.available_units,
    });
    const imageUrls = getOpenAIFeedImageUrls(product, imageManifest);
    const variants = buildCurrentFeedVariants(
      product,
      url,
      currency,
      availability
    );

    const item: CurrentOpenAIFeedItem = {
      id: product.id,
      title: product.name,
      description: {
        plain: stripHtmlTags(product.description || '')
          .trim()
          .slice(0, PRODUCT_DESCRIPTION_MAX_LENGTH),
      },
      url,
      media: imageUrls.map((imageUrl) => ({ type: 'image', url: imageUrl })),
      variants,
    };

    const line = JSON.stringify(item);
    if (variants.some((variant) => variant.availability.available)) {
      inStockLines.push(line);
    } else {
      outOfStockLines.push(line);
    }
  }

  return [...inStockLines, ...outOfStockLines];
}
