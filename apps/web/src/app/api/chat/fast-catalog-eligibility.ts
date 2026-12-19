import { requiresProductSelection } from '@baci/shared/lib';
import { hasVariantInventory } from '@/ai/chat-catalog-inventory';
import {
  type ChatProductResult,
  variantParentQuantity,
} from '@/ai/chat-product-result';
import { WIFI_ONLY_PHONE_NAME } from '@/config/wifi-only-phone-name-pattern';
import { resolvePublicProductOption } from '@/lib/resolve-public-product-option';
import { normalizeStorefrontProductVariants } from '@/lib/storefront-product-variants';
import {
  hasConnectivityValue,
  isWifiOnlyConnectivity,
} from './fast-catalog-wifi';

export interface FastCatalogVariant {
  id: string;
  product_id: string;
  primary_image?: string | null;
  images?: unknown;
  attributes?: Record<string, unknown> | null;
  price_override?: number | string | null;
  stock_quantity?: number | null;
  effective_policy?: string | null;
  available_units?: number | null;
  condition?: string | null;
  status?: string | null;
  is_active?: boolean | null;
  is_inventory_anchor?: boolean | null;
  archived_at?: string | null;
  deleted_at?: string | null;
}

export function catalogVariantChoices(
  product: ChatProductResult,
  variants: FastCatalogVariant[]
) {
  return normalizeStorefrontProductVariants(
    variants.filter((variant) => variant.product_id === product.id),
    {
      merchantId: '',
      productId: product.id,
      parentStock: variantParentQuantity(product),
    }
  );
}

// A variant's explicit connectivity takes precedence over an inherited
// parent specification. An explicitly named Wi-Fi-only phone is never
// an ordinary cellular offer.
export function offerWifiOnly(
  product: ChatProductResult,
  attributes?: Record<string, unknown>,
  parentWifiOnly = false
) {
  if (hasConnectivityValue(attributes))
    return isWifiOnlyConnectivity(attributes);
  return (
    WIFI_ONLY_PHONE_NAME.test(product.name) ||
    parentWifiOnly ||
    product.wifi_only
  );
}

export function matchesCatalogConnectivity(
  product: ChatProductResult,
  wifiOnly: boolean,
  attributes?: Record<string, unknown>,
  parentWifiOnly = false
) {
  const named = WIFI_ONLY_PHONE_NAME.test(product.name);
  if (named && !wifiOnly) return false;
  return !!offerWifiOnly(product, attributes, parentWifiOnly) === wifiOnly;
}

// A parent cannot be quoted when a condition choice has no verifiable
// SKU. The same selection metadata drives the storefront and both readers.
export function canVerifyListing(product: ChatProductResult) {
  return (
    product.status === 'active' &&
    !product.has_condition_offers &&
    (hasVariantInventory(product) || !requiresProductSelection(product))
  );
}

export function selectFastCatalogProducts(
  products: ChatProductResult[],
  variants: FastCatalogVariant[],
  options: {
    isPhoneCategory: boolean;
    maxPrice?: number;
    exclusiveMaxPrice?: boolean;
    wifiOnly: boolean;
    phoneProductIds?: ReadonlySet<string>;
    parentWifiOnlyIds?: ReadonlySet<string>;
  }
): ChatProductResult[] {
  const withinBudget = (price: number) =>
    options.maxPrice === undefined ||
    (options.exclusiveMaxPrice
      ? price < options.maxPrice
      : price <= options.maxPrice);
  return products.filter((product) => {
    const isPhoneCategory =
      options.isPhoneCategory ||
      options.phoneProductIds?.has(product.id) === true;
    if (!canVerifyListing(product)) return false;
    const matchesConnectivity = (attributes?: Record<string, unknown>) =>
      !isPhoneCategory ||
      matchesCatalogConnectivity(
        product,
        options.wifiOnly,
        attributes,
        options.parentWifiOnlyIds?.has(product.id)
      );
    if (!hasVariantInventory(product)) {
      if (!matchesConnectivity()) return false;
      return (
        (!product.manage_stock || (product.stock ?? 0) > 0) &&
        Number.isFinite(product.price) &&
        product.price > 0 &&
        withinBudget(product.price)
      );
    }

    const choices = catalogVariantChoices(product, variants);
    return choices.some((variant) => {
      if (!matchesConnectivity(variant.attributes)) return false;
      const option = resolvePublicProductOption(product, { variant });
      return (
        option.purchasable &&
        typeof option.price === 'number' &&
        Number.isFinite(option.price) &&
        option.price > 0 &&
        withinBudget(option.price)
      );
    });
  });
}
