'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { CartContext, useCart, useCartSafe } from '@/hooks/cart/cart-context';
import {
  findMatchingCartLineIndex,
  resolveCartLineAssurance,
} from '@/hooks/cart/cart-line-merge-policy';
import {
  DEFAULT_DEFERRED_VALIDATION_TIMEOUT_MS,
  generateCartItemId,
} from '@/hooks/cart/cart-persistence';
import type {
  AddToCartOptions,
  CartContextType,
  CartItem,
} from '@/hooks/cart/cart-types';

// Re-exported so existing importers keep working; the helper lives in ./cart/cart-persistence.
export { clearCartStorage } from '@/hooks/cart/cart-persistence';

import {
  type AssurancePlanId,
  computeAssuranceFeeForItem,
} from '@baci/shared/insurance';
import {
  resolveAssuranceMerchantSetting,
  resolveDefaultVariantSelection,
} from '@baci/shared/lib';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { DEFAULT_ASSURANCE_RATE } from '@/lib/checkout/constants';
import { logger } from '@/lib/logger';
import type { Product } from '@/lib/products';
import {
  findQuantityEditTargetIndex,
  matchesLocalCartLine,
} from './cart/cart-quantity-edit';
import { projectDefaultVariantProduct } from './cart/project-default-variant-product';
import {
  canAddSantaOffer,
  resolveSantaMerchantCurrency,
} from './cart/santa-offer-add';
import { useLocalCartStore } from './cart/use-local-cart-store';

interface CartProviderProps {
  children: ReactNode;
  /** Enable Smart Cart Pro features (price negotiation, assurance, upsells) */
  enableSmartCartPro?: boolean;
  /** Initial merchant slug to scope the cart */
  merchantSlug?: string | null;
  /** User ID to scope cart to authenticated user (prevents guest cart leakage) */
  userId?: string | null;
  /** Defer background validation until idle/interaction to keep startup lighter */
  deferValidationUntilIdle?: boolean;
  /** Fallback timeout when deferring validation activation */
  validationActivationTimeoutMs?: number;
}

/**
 * Unified Cart Provider
 *
 * Combines basic cart functionality with optional Smart Cart Pro features.
 * Smart Cart Pro features are only active when enableSmartCartPro is true.
 */
// Unified Cart Provider
export const CartProvider = ({
  children,
  enableSmartCartPro = false,
  merchantSlug: initialMerchantSlug = null,
  userId: initialUserId = null,
  deferValidationUntilIdle = false,
  validationActivationTimeoutMs = DEFAULT_DEFERRED_VALIDATION_TIMEOUT_MS,
}: CartProviderProps) => {
  const {
    cart,
    merchantSlug,
    merchantSlugRef,
    isHydrated,
    updateCart,
    clearCart,
    setMerchantSlug,
  } = useLocalCartStore({
    initialMerchantSlug,
    initialUserId,
    deferValidationUntilIdle,
    validationActivationTimeoutMs,
  });

  // Smart Cart Pro state
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [lastAddedProduct, setLastAddedProduct] = useState<Product | null>(
    null
  );
  const [showUpsell, setShowUpsell] = useState(false);
  const upsellTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const merchantContext = useMerchantSafe();

  // Cleanup upsell timer on unmount
  useEffect(() => {
    return () => {
      if (upsellTimerRef.current) {
        clearTimeout(upsellTimerRef.current);
      }
    };
  }, []);

  // ========== BASIC CART OPERATIONS ==========

  const addToCart = (
    product: Product,
    quantity: number = 1,
    options?: AddToCartOptions
  ) => {
    const defaultVariantSelection =
      product.has_variants && !options?.variantId
        ? resolveDefaultVariantSelection(product)
        : null;
    const normalizedOptions =
      defaultVariantSelection && !options?.variantId
        ? {
            ...options,
            variantId: defaultVariantSelection.variant.id,
            variantAttributes: defaultVariantSelection.attributes,
            color: options?.color ?? defaultVariantSelection.color,
            condition: options?.condition ?? defaultVariantSelection.condition,
            storage: options?.storage ?? defaultVariantSelection.storage,
          }
        : options;
    const productForCart =
      defaultVariantSelection && !options?.variantId
        ? projectDefaultVariantProduct(product, defaultVariantSelection)
        : product;
    const santaOffer = normalizedOptions?.santaOffer;
    const contextMerchant = merchantContext?.merchant;
    // Stock validation: Prevent adding out-of-stock items
    if (productForCart.manage_stock && (productForCart.stock ?? 0) <= 0) {
      logger.warn({
        message: 'Attempted to add out-of-stock product to cart',
        productId: productForCart.id,
        productName: productForCart.name,
        stock: productForCart.stock,
      });
      return 'rejected'; // Silently reject - UI should show out of stock state
    }

    // Variant validation: Prevent adding variant products without selection
    if (product.has_variants && !normalizedOptions?.variantId) {
      logger.warn({
        message: 'Attempted to add variant product without selecting variant',
        productId: productForCart.id,
        productName: productForCart.name,
      });
      return 'rejected';
    }

    // The add-time assurance default resolves against the live merchant
    // shipping-insurance setting via the shared resolver, mirroring
    // StorefrontCartProvider.
    const shippingInsuranceEnabled = resolveAssuranceMerchantSetting({
      contextSlug: contextMerchant?.slug,
      contextSetting:
        contextMerchant?.feature_settings?.shipping_insurance_enabled,
      cartSlug: merchantSlug,
    });

    const applied = updateCart((prev) => {
      if (
        santaOffer &&
        !canAddSantaOffer(
          santaOffer,
          productForCart,
          quantity,
          prev.some((line) => line.id === productForCart.id),
          resolveSantaMerchantCurrency(contextMerchant, merchantSlugRef.current)
        )
      )
        return prev;
      const cartItemId = generateCartItemId(
        productForCart.id,
        normalizedOptions
      );

      // Robust duplicate check: Match by cartItemId OR Legacy ID/Variant
      const existingItemIndex = findMatchingCartLineIndex(prev, {
        productId: product.id,
        cartItemId,
        options,
        normalizedOptions,
      });

      if (existingItemIndex >= 0) {
        // Update existing item
        const newCart = [...prev];
        const item = newCart[existingItemIndex];
        newCart[existingItemIndex] = {
          ...item,
          quantity: item.quantity + quantity,
          // Ensure cartItemId is set on legacy item upgrade
          cartItemId: item.cartItemId || cartItemId,
          hasAssurance: resolveCartLineAssurance(normalizedOptions, item, {
            smartCartProEnabled: enableSmartCartPro,
            merchantSlug,
            shippingInsuranceEnabled,
          }),
        };
        return newCart;
      }

      // Add new item
      return [
        ...prev,
        {
          ...productForCart,
          cartItemId,
          quantity,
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
          ...(santaOffer
            ? { isSantaOffer: true, santaOfferId: santaOffer.santaOfferId }
            : {}),
          ...(santaOffer && santaOffer.grantedPrice < productForCart.price
            ? {
                negotiatedPrice: santaOffer.grantedPrice,
                negotiationStatus: 'accepted' as const,
              }
            : { negotiationStatus: 'none' as const }),
          hasAssurance: resolveCartLineAssurance(normalizedOptions, undefined, {
            smartCartProEnabled: enableSmartCartPro,
            merchantSlug,
            shippingInsuranceEnabled,
          }),
          assuranceRate: DEFAULT_ASSURANCE_RATE,
        },
      ];
    });
    if (!applied) return 'rejected';

    // Smart Cart Pro: Trigger upsell
    if (enableSmartCartPro) {
      setLastAddedProduct(productForCart);
      upsellTimerRef.current = setTimeout(() => {
        setShowUpsell(true);
      }, 500);
    }
    return 'applied';
  };

  const removeFromCart = (
    cartItemIdOrProductId: string,
    variantId?: string
  ) => {
    updateCart((prev) =>
      prev.filter(
        (item) => !matchesLocalCartLine(item, cartItemIdOrProductId, variantId)
      )
    );
  };

  const updateQuantity = (
    cartItemIdOrProductId: string,
    quantity: number,
    variantId?: string
  ) => {
    updateCart((prev) => {
      const targetIndex = findQuantityEditTargetIndex(
        prev,
        cartItemIdOrProductId,
        variantId
      );
      if (targetIndex === -1) return prev;

      const item = prev[targetIndex];
      const moq = item.minimum_order_quantity || 1;

      // Logic: If q <= 0, remove. If q < moq, set to moq. Else set to q.
      // But if q=0 specifically, user probably clicked "Remove" or minus until 0.
      // Platform logic: if q < moq -> if q==0 remove, else set to moq.

      if (quantity <= 0) {
        // Return cart without this item
        return prev.filter((_, idx) => idx !== targetIndex);
      }

      let finalQuantity = quantity;
      if (quantity < moq) {
        finalQuantity = moq;
      }

      if (item.isSantaOffer && finalQuantity !== 1) return prev;
      const newCart = [...prev];
      newCart[targetIndex] = { ...item, quantity: finalQuantity };
      return newCart;
    });
  };

  // ========== SMART CART PRO: PRICE NEGOTIATION ==========

  const applyNegotiatedPrice = (cartItemId: string, newPrice: number) => {
    if (!enableSmartCartPro) return;
    updateCart((prev) =>
      prev.map((item) =>
        item.cartItemId === cartItemId
          ? {
              ...item,
              negotiatedPrice: newPrice,
              negotiationStatus: 'accepted',
            }
          : item
      )
    );
  };

  const applyCartWideNegotiation = (newTotal: number) => {
    if (!enableSmartCartPro) return;

    updateCart((prev) => {
      const currentTotal = prev.reduce((sum, item) => {
        const price = item.negotiatedPrice ?? item.price;
        return sum + price * item.quantity;
      }, 0);
      if (currentTotal <= 0) return prev;
      const ratio = newTotal / currentTotal;

      return prev.map((item) => {
        const currentPrice = item.negotiatedPrice ?? item.price;
        return {
          ...item,
          negotiatedPrice: currentPrice * ratio,
          negotiationStatus: 'accepted',
        };
      });
    });
  };

  // ========== SMART CART PRO: DEVICE ASSURANCE ==========

  const toggleAssurance = (cartItemId: string) => {
    if (!enableSmartCartPro) return;
    updateCart((prev) =>
      prev.map((item) =>
        item.cartItemId === cartItemId
          ? { ...item, hasAssurance: !item.hasAssurance }
          : item
      )
    );
  };

  const selectAssurancePlan = (cartItemId: string, planId: AssurancePlanId) => {
    if (!enableSmartCartPro) return;
    updateCart((prev) =>
      prev.map((item) =>
        item.cartItemId === cartItemId
          ? { ...item, hasAssurance: true, assurancePlanId: planId }
          : item
      )
    );
  };

  // ========== SMART CART PRO: UPSELL ==========

  const dismissUpsell = () => {
    setShowUpsell(false);
  };

  // ========== COMPUTED VALUES ==========

  const cartCount = cart.reduce((total, item) => total + item.quantity, 0);

  const cartTotal = (() => {
    try {
      return cart.reduce((total, item) => {
        const rawPrice = item.negotiatedPrice ?? item.price;
        const price =
          typeof rawPrice === 'number' && !Number.isNaN(rawPrice)
            ? rawPrice
            : 0;
        const quantity =
          typeof item.quantity === 'number' && !Number.isNaN(item.quantity)
            ? item.quantity
            : 0;
        const itemTotal = price * quantity;
        const assuranceCost = item.hasAssurance
          ? item.assurancePlanId
            ? computeAssuranceFeeForItem({
                unitPrice: price,
                quantity,
                planId: item.assurancePlanId,
              })
            : itemTotal * (item.assuranceRate ?? DEFAULT_ASSURANCE_RATE)
          : 0;
        return total + itemTotal + assuranceCost;
      }, 0);
    } catch (e) {
      console.error('Error calculating cartTotal:', e);
      return 0;
    }
  })();

  // Aliases for V2 compatibility
  const totalItems = cartCount;
  const subtotal = cartTotal;

  // ========== CONTEXT VALUE ==========

  const value: CartContextType = {
    // Basic
    cart,
    merchantSlug,
    addToCart,
    removeFromCart,
    updateQuantity,
    clearCart,
    setMerchantSlug,
    cartCount,
    cartTotal,
    totalItems,
    subtotal,

    // Smart Cart Pro: Cart UI
    isCartOpen,
    setIsCartOpen,

    // Smart Cart Pro: Negotiation (only if enabled)
    applyNegotiatedPrice: enableSmartCartPro ? applyNegotiatedPrice : undefined,
    applyCartWideNegotiation: enableSmartCartPro
      ? applyCartWideNegotiation
      : undefined,

    // Smart Cart Pro: Assurance (only if enabled)
    toggleAssurance: enableSmartCartPro ? toggleAssurance : undefined,
    selectAssurancePlan: enableSmartCartPro ? selectAssurancePlan : undefined,

    // Smart Cart Pro: Upsell
    lastAddedProduct,
    showUpsell: enableSmartCartPro ? showUpsell : false,
    dismissUpsell,

    // Feature flag
    hasSmartCartPro: enableSmartCartPro,

    // Hydration state
    isHydrated,
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
};

export type { CartContextType, CartItem };
export { useCart, useCartSafe };
