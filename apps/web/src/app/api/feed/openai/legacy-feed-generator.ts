import { toGoogleListingCondition } from '@baci/shared/lib/product-condition';
import {
  resolveCatalogProductAvailability,
  resolveCatalogVariantAvailability,
} from '@baci/shared/lib/product-inventory';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { stripHtmlTags } from '@/lib/sanitize-core';
import {
  buildAgentPolicyUrls,
  buildAgentProductUrl,
  trimTrailingSlash,
} from '@/lib/storefront-agent-urls';
import { normalizeSeoCurrencyPrice } from '@/lib/storefront-currency-price';
import { productManufacturerIdentifiers } from '@/lib/variant-product-identifiers';
import type { ImageManifestMap } from '../google-merchant/feed-builder';
import {
  DEFAULT_RETURN_DAYS,
  PRODUCT_DESCRIPTION_MAX_LENGTH,
} from './feed-constants';
import type { OpenAIFeedVariant } from './feed-data';
import type {
  Merchant,
  OpenAIFeedItem,
  Product,
  ProductCondition,
} from './feed-types';
import { resolveLegacyFeedImages } from './legacy-feed-images';
import { variantStorageDescription } from './variant-storage-description';

const { normalizeParentProductIdentifiers, resolveVariantProductIdentifiers } =
  productManufacturerIdentifiers;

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

function toLegacyPolicyAwareProductInput(product: Product) {
  return {
    status: product.status,
    manage_stock: product.manage_stock !== false,
    stock: product.stock,
    stock_quantity: product.stock_quantity,
    inventory_tracking_policy: product.inventory_tracking_policy,
    effective_policy: product.effective_policy,
    available_units: product.available_units,
  };
}

function buildPlainDescription(product: Product) {
  return stripHtmlTags(product.description || '')
    .trim()
    .slice(0, PRODUCT_DESCRIPTION_MAX_LENGTH);
}

function buildVariantTitle(product: Product, variant: OpenAIFeedVariant) {
  const color = variant.attributes?.color || variant.attributes?.Color;
  const size = variant.attributes?.size || variant.attributes?.Size;
  const storage = variant.attributes?.storage || variant.attributes?.Storage;
  const titleParts = [product.name];

  if (color) titleParts.push(color);
  if (size) titleParts.push(size);
  if (storage) titleParts.push(storage);

  return titleParts.join(' - ');
}

function buildVariantFeedItem({
  product,
  variant,
  merchant,
  baseUrl,
  currency,
  merchantUrl,
  imageManifest,
}: {
  product: Product;
  variant: OpenAIFeedVariant;
  merchant: Merchant;
  baseUrl: string;
  currency: string;
  merchantUrl: string;
  imageManifest: ImageManifestMap;
}): OpenAIFeedItem | null {
  const rawFinalPrice = variant.price_override ?? product.price;
  const itemId = variant.sku || variant.id;

  if (!itemId || !Number.isFinite(rawFinalPrice) || rawFinalPrice <= 0) {
    return null;
  }

  const finalPrice = normalizeFeedPrice(rawFinalPrice, currency);

  const resolvedAvailability = resolveCatalogVariantAvailability(
    toLegacyPolicyAwareProductInput(product),
    variant,
    { missingVariantStockPolicy: 'zero' }
  );
  const stockCount = resolvedAvailability.stockQuantity;
  const availability: OpenAIFeedItem['availability'] =
    resolvedAvailability.availability;
  const color = variant.attributes?.color || variant.attributes?.Color;
  const size = variant.attributes?.size || variant.attributes?.Size;
  const identifiers = resolveVariantProductIdentifiers(variant.attributes);

  return {
    enable_search: true,
    enable_checkout: true,
    id: itemId,
    item_group_id: product.id,
    gtin: identifiers.gtin,
    mpn: identifiers.mpn,
    title: buildVariantTitle(product, variant),
    description: variantStorageDescription(
      buildPlainDescription(product),
      variant.attributes?.storage || variant.attributes?.Storage
    ).slice(0, PRODUCT_DESCRIPTION_MAX_LENGTH),
    link: buildAgentProductUrl({ baseUrl, product }),
    condition: resolveOpenAIFeedCondition(variant.condition, product.condition),
    product_type: product.category || product.google_product_category,
    brand: product.brand || merchant.business_name,
    ...resolveLegacyFeedImages(product, variant, imageManifest),
    price: `${finalPrice.toFixed(2)} ${currency}`,
    availability,
    quantity: stockCount,
    color,
    size,
    merchant_name: merchant.business_name,
    merchant_url: merchantUrl,
    ...buildAgentPolicyUrls(baseUrl),
    return_days: DEFAULT_RETURN_DAYS,
  };
}

function buildSimpleFeedItem({
  product,
  merchant,
  baseUrl,
  currency,
  merchantUrl,
  imageManifest,
}: {
  product: Product;
  merchant: Merchant;
  baseUrl: string;
  currency: string;
  merchantUrl: string;
  imageManifest: ImageManifestMap;
}): OpenAIFeedItem | null {
  const itemId = product.sku || product.id;

  if (!itemId || !Number.isFinite(product.price) || product.price <= 0) {
    return null;
  }

  const productIdentifiers = normalizeParentProductIdentifiers(product);

  const resolvedAvailability = resolveCatalogProductAvailability(
    toLegacyPolicyAwareProductInput(product)
  );
  const stockCount = resolvedAvailability.stockQuantity;
  const availability: OpenAIFeedItem['availability'] =
    resolvedAvailability.availability;
  const normalizedPrice = normalizeFeedPrice(product.price, currency);
  const normalizedCompareAtPrice =
    product.compare_at_price && product.compare_at_price > product.price
      ? normalizeFeedPrice(product.compare_at_price, currency)
      : undefined;
  const formattedPrice = `${normalizedPrice.toFixed(2)} ${currency}`;
  const salePrice =
    normalizedCompareAtPrice && normalizedCompareAtPrice > normalizedPrice
      ? formattedPrice
      : undefined;
  const regularPrice =
    normalizedCompareAtPrice && normalizedCompareAtPrice > normalizedPrice
      ? `${normalizedCompareAtPrice.toFixed(2)} ${currency}`
      : formattedPrice;
  const shippingWeight =
    product.weight_value && product.weight_unit
      ? `${product.weight_value} ${product.weight_unit}`
      : undefined;

  return {
    enable_search: true,
    enable_checkout: true,
    id: itemId,
    gtin: productIdentifiers.gtin,
    mpn: productIdentifiers.mpn,
    title: product.name,
    description: buildPlainDescription(product),
    link: buildAgentProductUrl({ baseUrl, product }),
    condition: resolveOpenAIFeedCondition(undefined, product.condition),
    product_type: product.category || product.google_product_category,
    brand: product.brand || merchant.business_name,
    ...resolveLegacyFeedImages(product, undefined, imageManifest),
    price: regularPrice,
    sale_price: salePrice,
    availability,
    quantity: stockCount,
    shipping_weight: shippingWeight,
    merchant_name: merchant.business_name,
    merchant_url: merchantUrl,
    ...buildAgentPolicyUrls(baseUrl),
    return_days: DEFAULT_RETURN_DAYS,
  };
}

function stringifyFeedItem(feedItem: OpenAIFeedItem) {
  const cleanItem = Object.fromEntries(
    Object.entries(feedItem).filter(([, value]) => value !== undefined)
  );

  return JSON.stringify(cleanItem);
}

export function generateOpenAIFeed(
  products: Product[],
  merchant: Merchant,
  baseUrl: string,
  imageManifest: ImageManifestMap = {}
): string[] {
  const currency = resolveMerchantCurrencyConfig(merchant).code;
  const merchantUrl = trimTrailingSlash(baseUrl);
  const inStockFeedItems: string[] = [];
  const outOfStockFeedItems: string[] = [];
  const validProducts = products.filter(
    (product) => product.name && product.name.trim() !== ''
  );

  const pushItem = (feedItem: OpenAIFeedItem | null) => {
    if (!feedItem) {
      return;
    }

    const line = stringifyFeedItem(feedItem);
    if (feedItem.availability === 'in_stock') {
      inStockFeedItems.push(line);
    } else {
      outOfStockFeedItems.push(line);
    }
  };

  for (const product of validProducts) {
    if (product.variants?.length) {
      for (const variant of product.variants) {
        pushItem(
          buildVariantFeedItem({
            product,
            variant,
            merchant,
            baseUrl,
            currency,
            merchantUrl,
            imageManifest,
          })
        );
      }

      continue;
    }

    pushItem(
      buildSimpleFeedItem({
        product,
        merchant,
        baseUrl,
        currency,
        merchantUrl,
        imageManifest,
      })
    );
  }

  return [...inStockFeedItems, ...outOfStockFeedItems];
}
