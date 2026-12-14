import {
  isAccessoryOrGiftItem,
  isAssuranceEligibleItem,
} from '@baci/shared/insurance';
import { resolveAddedLineAssurance } from '@baci/shared/lib';
import type { Product } from '@/lib/products';
import { canAddVerifiedVariant } from './can-add-verified-variant';
import {
  capAddedSimpleLineQuantity,
  type SimpleLineAddCaps,
} from './cart-stock-caps';
import { DEFAULT_ASSURANCE_RATE, generateCartItemId } from './cart-storage';
import type { AddToCartOptions, CartItem } from './cart-types';
import { findMergingCartLineIndex } from './find-merging-cart-line';
import { canAddSantaOffer } from './santa-offer-add';

export interface StorefrontCartLineAddAssurance {
  smartCartProEnabled: boolean;
  merchantSlug: string | null;
  hasQuizVoucher: boolean;
  shippingInsuranceEnabled?: boolean;
}

export interface StorefrontCartLineAddInput {
  previousCart: CartItem[];
  product: Product;
  productForCart: Product;
  normalizedOptions?: AddToCartOptions;
  currency?: string | null;
  quantity: number;
  lineInstanceId?: string;
  caps: SimpleLineAddCaps;
  assurance: StorefrontCartLineAddAssurance;
}

/**
 * Fresh-or-merge line add for `StorefrontCartProvider.addToCart`.
 *
 * Split out of the provider (Boy Scout Rule): the stock-cap gate plus the
 * merge-into-existing / append-new-line branches with the per-line
 * assurance decision. Returns the same cart reference when caps keep the
 * previous cart, so the caller can bail out without further work.
 */
export function applyStorefrontCartLineAdd({
  previousCart,
  product,
  productForCart,
  normalizedOptions,
  currency,
  quantity,
  lineInstanceId,
  caps,
  assurance,
}: StorefrontCartLineAddInput): CartItem[] {
  // The provider serializes same-tick adds through previousCart, even across
  // different cards. Only explicit SKU projections carry SKU-level stock.
  const sku =
    normalizedOptions?.verifiedVariant === true && normalizedOptions.variantId;
  if (
    sku &&
    !canAddVerifiedVariant(previousCart, productForCart, sku, quantity)
  )
    return previousCart;
  const santaOffer = normalizedOptions?.santaOffer;
  if (
    santaOffer &&
    !canAddSantaOffer(
      santaOffer,
      productForCart,
      quantity,
      previousCart.some((line) => line.id === productForCart.id),
      currency
    )
  ) {
    return previousCart;
  }
  const cartItemId = generateCartItemId(productForCart.id, normalizedOptions);
  const existingIndex = findMergingCartLineIndex(
    previousCart,
    product,
    normalizedOptions
  );
  if (existingIndex >= 0) {
    const nextCart = [...previousCart];
    const existingItem = nextCart[existingIndex];
    // The merged line may only take remaining pool headroom outside
    // its siblings.
    const capped = capAddedSimpleLineQuantity({
      caps,
      cart: previousCart,
      productId: productForCart.id,
      excludeIndex: existingIndex,
      quantity: existingItem.quantity + quantity,
    });
    if ('keepPrevious' in capped) {
      return previousCart;
    }
    nextCart[existingIndex] = {
      ...existingItem,
      // Refresh the cap metadata from the live product: the merged
      // quantity was computed under the fresh allocation/pool, so the
      // retained stock scalars must match — otherwise the next
      // quantity edit re-clamps the line from stale values. Partial
      // projections (chat/agent adds) omit pool fields, so a missing
      // value keeps the stored one rather than erasing it.
      stock: productForCart.stock ?? existingItem.stock,
      stock_quantity:
        productForCart.stock_quantity ?? existingItem.stock_quantity,
      inventory_tracking_policy:
        productForCart.inventory_tracking_policy ??
        existingItem.inventory_tracking_policy,
      quantity: capped.quantity,
      cartItemId: existingItem.cartItemId || cartItemId,
      hasAssurance: resolveAddedLineAssurance(
        normalizedOptions?.hasAssurance,
        existingItem,
        assurance
      ),
    };
    return nextCart;
  }
  // The new line may only take remaining pool headroom.
  const capped = capAddedSimpleLineQuantity({
    caps,
    cart: previousCart,
    productId: productForCart.id,
    quantity,
  });
  if ('keepPrevious' in capped) {
    return previousCart;
  }
  const effectivePrice =
    santaOffer && santaOffer.grantedPrice < productForCart.price
      ? santaOffer.grantedPrice
      : productForCart.price;
  const assuranceInput = {
    name: productForCart.name,
    brand: productForCart.brand,
    category:
      productForCart.category ?? productForCart.categories?.name ?? null,
    categorySlug:
      productForCart.category_slug ?? productForCart.categories?.slug ?? null,
    price: effectivePrice,
    isQuizGift: assurance.hasQuizVoucher,
  };
  const freshHasAssurance =
    normalizedOptions?.hasAssurance === undefined &&
    (isAccessoryOrGiftItem(assuranceInput) ||
      !isAssuranceEligibleItem(assuranceInput))
      ? false
      : resolveAddedLineAssurance(
          normalizedOptions?.hasAssurance,
          undefined,
          assurance
        );

  return [
    ...previousCart,
    {
      ...productForCart,
      cartItemId,
      ...(lineInstanceId ? { cartLineInstanceId: lineInstanceId } : {}),
      quantity: capped.quantity,
      variantId: normalizedOptions?.variantId,
      variantAttributes: normalizedOptions?.variantAttributes,
      selectedColor: normalizedOptions?.color,
      selectedColorValue: normalizedOptions?.colorValue,
      secondaryColor: normalizedOptions?.secondaryColor,
      secondaryColorValue: normalizedOptions?.secondaryColorValue,
      selectedStorage: normalizedOptions?.storage,
      condition: normalizedOptions?.condition as
        | 'new'
        | 'used'
        | 'open_box'
        | 'refurbished'
        | undefined,
      offerId: normalizedOptions?.offerId,
      quizAwardId: normalizedOptions?.quizAwardId,
      quizVoucherToken: normalizedOptions?.quizVoucherToken,
      ...(santaOffer
        ? {
            isSantaOffer: true,
            santaOfferId: santaOffer.santaOfferId,
            ...(santaOffer.grantedPrice < productForCart.price
              ? {
                  negotiatedPrice: santaOffer.grantedPrice,
                  negotiationStatus: 'accepted' as const,
                }
              : { negotiationStatus: 'none' as const }),
          }
        : { negotiationStatus: 'none' as const }),
      hasAssurance: freshHasAssurance,
      assuranceRate: DEFAULT_ASSURANCE_RATE,
    },
  ];
}
