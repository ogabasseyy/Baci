import { toGoogleListingCondition } from '@baci/shared/lib/product-condition';
import { normalizeSeoCurrencyPrice } from './storefront-currency-price';
import { getProductPriceRange } from './storefront-product-price-seo';
import {
  getStorefrontOpenGraphImages,
  getStorefrontTwitterImages,
} from './storefront-social-images';

type ProductImageCandidate =
  | string
  | {
      url?: string | null;
      alt?: string | null;
    };

interface StorefrontProductSocialMetadataInput {
  name: string;
  image?: string | null;
  imageLarge?: string | null;
  images?: Array<ProductImageCandidate | null | undefined> | null;
  price?: number | null;
  base_price?: number | null;
  sale_price?: number | null;
  min_variant_price?: number | null;
  max_variant_price?: number | null;
  variants?: Array<
    | {
        price_override?: number | null;
        stock_quantity?: number | null;
      }
    | null
    | undefined
  > | null;
  offers?: Array<
    | {
        price?: number | null;
        status?: string | null;
        stock_quantity?: number | null;
      }
    | null
    | undefined
  > | null;
  stock_quantity?: number | null;
  quantity?: number | null;
  manage_stock?: boolean | null;
  track_quantity?: boolean | null;
  condition?: string | null;
}

function getPrimaryProductImage(
  product: StorefrontProductSocialMetadataInput
): string | null {
  for (const image of product.images || []) {
    if (typeof image === 'string' && image.trim()) {
      return image;
    }

    if (
      image &&
      typeof image === 'object' &&
      typeof image.url === 'string' &&
      image.url.trim()
    ) {
      return image.url;
    }
  }

  return product.imageLarge || product.image || null;
}

function getProductPriceAmount(
  product: StorefrontProductSocialMetadataInput
): number | null {
  return getProductPriceRange(product)?.min ?? null;
}

function getProductAvailability(
  product: StorefrontProductSocialMetadataInput,
  hasAdvertisablePrice: boolean
): 'in stock' | 'out of stock' | undefined {
  const managesStock = Boolean(
    product.manage_stock ?? product.track_quantity ?? false
  );
  const stockQuantity = product.stock_quantity ?? product.quantity;

  if (!managesStock) {
    return 'in stock';
  }

  if (hasAdvertisablePrice) {
    return 'in stock';
  }

  if (typeof stockQuantity === 'number') {
    return stockQuantity > 0 ? 'in stock' : 'out of stock';
  }

  return undefined;
}

function normalizeCondition(condition: string | null | undefined) {
  const normalized = condition?.trim().toLowerCase();
  if (!normalized) {
    return undefined;
  }

  return toGoogleListingCondition(normalized) ?? normalized;
}

export function getStorefrontProductSocialMetadata(
  baseUrl: string,
  product: StorefrontProductSocialMetadataInput,
  currency: string
) {
  const primaryImage = getPrimaryProductImage(product);
  const rawPriceAmount = getProductPriceAmount(product);
  const priceAmount =
    rawPriceAmount !== null
      ? normalizeSeoCurrencyPrice(rawPriceAmount, currency)
      : null;
  const availability = getProductAvailability(product, priceAmount !== null);
  const condition = normalizeCondition(product.condition);

  const other: Record<string, string> = {};

  if (priceAmount !== null) {
    other['product:price:amount'] = String(priceAmount);
    other['product:price:currency'] = currency;
    other['twitter:label1'] = 'Price';
    other['twitter:data1'] = `${currency} ${priceAmount}`;
  }

  if (availability) {
    other['product:availability'] = availability;
    other['twitter:label2'] = 'Availability';
    other['twitter:data2'] =
      availability === 'in stock' ? 'In stock' : 'Out of stock';
  }

  if (condition) {
    other['product:condition'] = condition;
  }

  return {
    openGraphImages: getStorefrontOpenGraphImages(
      baseUrl,
      product.name,
      primaryImage
    ),
    twitterImages: getStorefrontTwitterImages(baseUrl, primaryImage),
    other,
  };
}
