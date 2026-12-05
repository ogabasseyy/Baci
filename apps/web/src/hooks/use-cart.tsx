'use client';

import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { CartContext, useCart, useCartSafe } from '@/hooks/cart/cart-context';
import {
  findMatchingCartLineIndex,
  resolveCartLineAssurance,
} from '@/hooks/cart/cart-line-merge-policy';
import {
  DEFAULT_DEFERRED_VALIDATION_TIMEOUT_MS,
  generateCartItemId,
  getCartFromStorage,
  getMerchantSlugFromStorage,
  saveCartToStorage,
  saveMerchantSlugToStorage,
} from '@/hooks/cart/cart-persistence';
import type {
  AddToCartOptions,
  CartContextType,
  CartItem,
} from '@/hooks/cart/cart-types';
import {
  applyValidationResults,
  createCartHash,
  validateStorefrontCart,
} from '@/hooks/cart/storefront-cart-validation';

// Re-exported so existing importers keep working; the helper lives in ./cart/cart-persistence.
export { clearCartStorage } from '@/hooks/cart/cart-persistence';

import {
  resolveAssuranceMerchantSetting,
  resolveDefaultVariantSelection,
} from '@baci/shared/lib';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { DEFAULT_ASSURANCE_RATE } from '@/lib/checkout/constants';
import { createCommittedSnapshotStore } from '@/lib/committed-snapshot-store';
import { logger } from '@/lib/logger';
import type { Product } from '@/lib/products';
import { projectDefaultVariantProduct } from './cart/project-default-variant-product';
import {
  canAddSantaOffer,
  resolveSantaMerchantCurrency,
} from './cart/santa-offer-add';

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
  const [cartStore, setCartStore] = useState(() =>
    createCommittedSnapshotStore<CartItem[]>([])
  );
  const activeCartStoreRef = useRef(cartStore);
  const cart = useSyncExternalStore(
    cartStore.subscribe,
    cartStore.getSnapshot,
    cartStore.getServerSnapshot
  );
  const [merchantSlug, setMerchantSlugState] = useState<string | null>(
    initialMerchantSlug
  );
  const merchantSlugRef = useRef(merchantSlug);
  const [userId, setUserId] = useState<string | null>(initialUserId);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isValidationActivated, setIsValidationActivated] = useState(
    !deferValidationUntilIdle
  );

  // Smart Cart Pro state
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [lastAddedProduct, setLastAddedProduct] = useState<Product | null>(
    null
  );
  const [showUpsell, setShowUpsell] = useState(false);
  const upsellTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 2026 Critical Fix: Track validation state to prevent infinite loops
  const lastValidatedCartHashRef = useRef<string>('');

  const merchantContext = useMerchantSafe();
  useLayoutEffect(() => {
    activeCartStoreRef.current = cartStore;
    merchantSlugRef.current = merchantSlug;
  }, [cartStore, merchantSlug]);

  // Re-sync the slug/user/cart when the identifying props change after the
  // initial hydration. Adjusting during render (a prev-prop comparison) avoids
  // the stale frame a prop-sync effect introduces, and only runs on an actual
  // prop change. The mount-time hydration (localStorage is unavailable during
  // SSR) still happens in the effect below until `isHydrated` flips.
  // See react.dev "Adjusting some state when a prop changes".
  const [prevInitialMerchantSlug, setPrevInitialMerchantSlug] =
    useState(initialMerchantSlug);
  const [prevInitialUserId, setPrevInitialUserId] = useState(initialUserId);
  if (
    isHydrated &&
    (initialMerchantSlug !== prevInitialMerchantSlug ||
      initialUserId !== prevInitialUserId)
  ) {
    setPrevInitialMerchantSlug(initialMerchantSlug);
    setPrevInitialUserId(initialUserId);
    const slugToUse = initialMerchantSlug || getMerchantSlugFromStorage();
    setMerchantSlugState(slugToUse);
    setUserId(initialUserId);
    setCartStore(
      createCommittedSnapshotStore(getCartFromStorage(slugToUse, initialUserId))
    );
  }

  // Hydrate cart + identifiers from localStorage after mount (storage is
  // unavailable during SSR); prop-driven changes are handled by the render-time
  // comparison above. The initial snapshot is empty for server rendering.
  // biome-ignore lint/correctness/useExhaustiveDependencies: mount-only hydration; prop changes handled during render
  useEffect(() => {
    const slugToUse = initialMerchantSlug || getMerchantSlugFromStorage();
    cartStore.publish(getCartFromStorage(slugToUse, initialUserId));
    setMerchantSlugState(slugToUse);
    setUserId(initialUserId);
    setIsHydrated(true);
  }, []);

  // If validation should run eagerly (no deferral), activate during render via
  // a prev-prop comparison rather than synchronously inside the effect. The
  // initial state already reflects `!deferValidationUntilIdle`, so this only
  // fires if the prop flips to eager at runtime.
  const [prevDeferValidation, setPrevDeferValidation] = useState(
    deferValidationUntilIdle
  );
  if (deferValidationUntilIdle !== prevDeferValidation) {
    setPrevDeferValidation(deferValidationUntilIdle);
    if (!deferValidationUntilIdle && !isValidationActivated) {
      setIsValidationActivated(true);
    }
  }

  useEffect(() => {
    if (isValidationActivated || !deferValidationUntilIdle) {
      return;
    }

    let cancelled = false;
    let idleCallbackId: number | undefined;
    let loadListenerAttached = false;
    const activateValidation = () => {
      if (!cancelled) {
        setIsValidationActivated(true);
      }
    };

    const scheduleIdleActivation = () => {
      if (cancelled || idleCallbackId !== undefined) {
        return;
      }

      if (typeof window.requestIdleCallback === 'function') {
        idleCallbackId = window.requestIdleCallback(activateValidation, {
          timeout: validationActivationTimeoutMs || 1000,
        });
        return;
      }

      idleCallbackId = window.setTimeout(activateValidation, 0);
    };

    const handleWindowLoad = () => {
      window.removeEventListener('load', handleWindowLoad);
      loadListenerAttached = false;
      scheduleIdleActivation();
    };

    const timeoutId =
      validationActivationTimeoutMs > 0
        ? window.setTimeout(activateValidation, validationActivationTimeoutMs)
        : undefined;

    if (document.readyState === 'complete') {
      scheduleIdleActivation();
    } else {
      loadListenerAttached = true;
      window.addEventListener('load', handleWindowLoad, { once: true });
    }

    window.addEventListener('pointerdown', activateValidation, {
      once: true,
      passive: true,
    });
    window.addEventListener('keydown', activateValidation, { once: true });
    window.addEventListener('scroll', activateValidation, {
      once: true,
      passive: true,
    });

    return () => {
      cancelled = true;

      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
      }

      if (idleCallbackId !== undefined) {
        if (typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(idleCallbackId);
        } else {
          window.clearTimeout(idleCallbackId);
        }
      }

      if (loadListenerAttached) {
        window.removeEventListener('load', handleWindowLoad);
      }

      window.removeEventListener('pointerdown', activateValidation);
      window.removeEventListener('keydown', activateValidation);
      window.removeEventListener('scroll', activateValidation);
    };
  }, [
    deferValidationUntilIdle,
    isValidationActivated,
    validationActivationTimeoutMs,
  ]);

  // Background validation: Remove ghost products and update stale prices
  useEffect(() => {
    if (!isHydrated || !isValidationActivated || cart.length === 0) return;

    // 2026 Critical Fix: Create a stable hash of cart item IDs+prices+quantities to detect meaningful changes
    // This prevents infinite loops when validation updates prices
    const cartHash = createCartHash(cart);

    // Skip if already validating or cart hasn't meaningfully changed
    if (cartHash === lastValidatedCartHashRef.current) {
      return;
    }

    const controller = new AbortController();

    const validateCart = async () => {
      // 2026 Critical Fix: Set validation lock
      lastValidatedCartHashRef.current = cartHash;

      try {
        const validation = await validateStorefrontCart(
          cart,
          controller.signal
        );
        if (!validation) return;

        // 2026 Critical Fix: Only update if there are actual changes
        const hasInvalidProducts =
          (validation.invalidProductIds?.length ?? 0) > 0;
        const hasPriceChanges = (validation.priceChanges?.length ?? 0) > 0;

        if (hasInvalidProducts || hasPriceChanges) {
          // Check if aborted before applying state
          if (
            controller.signal.aborted ||
            activeCartStoreRef.current !== cartStore
          )
            return;

          const current = cartStore.getSnapshot();
          const updated = applyValidationResults(current, validation);
          if (updated.length !== current.length) {
            logger.info({
              message: 'Removed ghost products from cart',
              count: current.length - updated.length,
              removedIds: validation.invalidProductIds ?? [],
            });
          }

          // Avoid validating the same corrected cart again.
          lastValidatedCartHashRef.current = createCartHash(updated);
          cartStore.publish(updated);
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          // Expected on cleanup/cancel
        } else {
          logger.error({
            message: 'Cart validation error',
            error: error as Error,
          });
        }
      }
    };

    // Run validation after a short delay to not block initial render
    const timer = setTimeout(validateCart, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [isHydrated, isValidationActivated, cart, cartStore]);

  // Persist to localStorage
  useEffect(() => {
    if (isHydrated) {
      saveCartToStorage(cart, merchantSlug, userId);
    }
  }, [cart, isHydrated, merchantSlug, userId]);

  // Cleanup upsell timer on unmount
  useEffect(() => {
    return () => {
      if (upsellTimerRef.current) {
        clearTimeout(upsellTimerRef.current);
      }
    };
  }, []);

  // ========== BASIC CART OPERATIONS ==========

  // React can batch rendering while every operation still reads and updates
  // the latest cart and returns the outcome of that write to its caller.
  const updateCart = (update: (current: CartItem[]) => CartItem[]) => {
    // A callback held across a merchant or account switch has no live cart.
    if (activeCartStoreRef.current !== cartStore) return false;
    const current = cartStore.getSnapshot();
    const next = update(current);
    if (current === next) return false;
    cartStore.publish(next);
    return true;
  };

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
      prev.filter((item) => {
        // 1. If variantId provided (Platform style), strictly match ID + Variant
        if (variantId) {
          return !(
            item.id === cartItemIdOrProductId && item.variantId === variantId
          );
        }

        // 2. If no variantId provided...

        // Match by cartItemId (V2 style)
        if (item.cartItemId && item.cartItemId === cartItemIdOrProductId)
          return false;

        // Match by Product ID (Simple Product - Platform/Legacy style)
        // Only remove if item definitely has no variant
        if (item.id === cartItemIdOrProductId && !item.variantId) return false;

        return true;
      })
    );
  };

  const updateQuantity = (
    cartItemIdOrProductId: string,
    quantity: number,
    variantId?: string
  ) => {
    updateCart((prev) => {
      // Find item logic matches removeFromCart logic
      const targetIndex = prev.findIndex((item) => {
        if (variantId) {
          return (
            item.id === cartItemIdOrProductId && item.variantId === variantId
          );
        }
        return (
          item.cartItemId === cartItemIdOrProductId ||
          (item.id === cartItemIdOrProductId && !item.variantId)
        );
      });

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

      const newCart = [...prev];
      newCart[targetIndex] = { ...item, quantity: finalQuantity };
      return newCart;
    });
  };

  const clearCart = () => {
    if (activeCartStoreRef.current !== cartStore) return;
    merchantSlugRef.current = null;
    cartStore.publish([]);
    setMerchantSlugState(null);
    saveMerchantSlugToStorage(null);
    logger.info({ message: 'Cart cleared' });
  };

  const setMerchantSlug = (slug: string) => {
    merchantSlugRef.current = slug;
    setMerchantSlugState(slug);
    saveMerchantSlugToStorage(slug);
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
          ? itemTotal * (item.assuranceRate ?? DEFAULT_ASSURANCE_RATE)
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
