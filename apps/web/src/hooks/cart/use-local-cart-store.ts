'use client';

import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  getCartFromStorage,
  getMerchantSlugFromStorage,
  saveCartToStorage,
  saveMerchantSlugToStorage,
} from '@/hooks/cart/cart-persistence';
import type { CartItem } from '@/hooks/cart/cart-types';
import {
  applyValidationResults,
  createCartHash,
  validateStorefrontCart,
} from '@/hooks/cart/storefront-cart-validation';
import { createCommittedSnapshotStore } from '@/lib/committed-snapshot-store';
import { logger } from '@/lib/logger';

interface UseLocalCartStoreOptions {
  initialMerchantSlug: string | null;
  initialUserId: string | null;
  deferValidationUntilIdle: boolean;
  validationActivationTimeoutMs: number;
}

interface UseLocalCartStoreResult {
  cart: CartItem[];
  merchantSlug: string | null;
  merchantSlugRef: RefObject<string | null>;
  isHydrated: boolean;
  updateCart: (update: (current: CartItem[]) => CartItem[]) => boolean;
  clearCart: () => void;
  setMerchantSlug: (slug: string) => void;
}

/**
 * Manages the committed-snapshot local cart store lifecycle, storage hydration/persistence,
 * and deferred background storefront validation.
 */
export function useLocalCartStore({
  initialMerchantSlug,
  initialUserId,
  deferValidationUntilIdle,
  validationActivationTimeoutMs,
}: UseLocalCartStoreOptions): UseLocalCartStoreResult {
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
  const lastValidatedCartHashRef = useRef<string>('');

  useLayoutEffect(() => {
    activeCartStoreRef.current = cartStore;
    merchantSlugRef.current = merchantSlug;
  }, [cartStore, merchantSlug]);

  // Re-sync the slug/user/cart when identifying props change after hydration.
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

  // Hydrate cart + identifiers from localStorage after mount; prop-driven
  // changes are handled during render above.
  // biome-ignore lint/correctness/useExhaustiveDependencies: mount-only hydration; prop changes handled during render
  useEffect(() => {
    const slugToUse = initialMerchantSlug || getMerchantSlugFromStorage();
    cartStore.publish(getCartFromStorage(slugToUse, initialUserId));
    setMerchantSlugState(slugToUse);
    setUserId(initialUserId);
    setIsHydrated(true);
  }, []);

  // Activate validation during render if the defer prop flips to eager.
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
    if (isValidationActivated || !deferValidationUntilIdle) return;

    let cancelled = false;
    let idleCallbackId: number | undefined;
    let loadListenerAttached = false;
    const activateValidation = () => {
      if (!cancelled) setIsValidationActivated(true);
    };

    const scheduleIdleActivation = () => {
      if (cancelled || idleCallbackId !== undefined) return;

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
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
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

  // Background validation: remove ghost products and update stale prices.
  useEffect(() => {
    if (!isHydrated || !isValidationActivated || cart.length === 0) return;

    const cartHash = createCartHash(cart);
    if (cartHash === lastValidatedCartHashRef.current) return;

    const controller = new AbortController();

    const validateCart = async () => {
      lastValidatedCartHashRef.current = cartHash;

      try {
        const validation = await validateStorefrontCart(
          cart,
          controller.signal
        );
        if (!validation) return;

        const hasInvalidProducts =
          (validation.invalidProductIds?.length ?? 0) > 0;
        const hasPriceChanges = (validation.priceChanges?.length ?? 0) > 0;

        if (hasInvalidProducts || hasPriceChanges) {
          if (
            controller.signal.aborted ||
            activeCartStoreRef.current !== cartStore
          ) {
            return;
          }

          const current = cartStore.getSnapshot();
          const updated = applyValidationResults(current, validation);
          if (updated.length !== current.length) {
            logger.info({
              message: 'Removed ghost products from cart',
              count: current.length - updated.length,
              removedIds: validation.invalidProductIds ?? [],
            });
          }

          lastValidatedCartHashRef.current = createCartHash(updated);
          cartStore.publish(updated);
        }
      } catch (error) {
        if (!(error instanceof Error && error.name === 'AbortError')) {
          logger.error({
            message: 'Cart validation error',
            error: error as Error,
          });
        }
      }
    };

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

  // A callback held across a merchant or account switch has no live cart.
  const updateCart = (update: (current: CartItem[]) => CartItem[]): boolean => {
    if (activeCartStoreRef.current !== cartStore) return false;
    const current = cartStore.getSnapshot();
    const next = update(current);
    if (current === next) return false;
    cartStore.publish(next);
    return true;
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

  return {
    cart,
    merchantSlug,
    merchantSlugRef,
    isHydrated,
    updateCart,
    clearCart,
    setMerchantSlug,
  };
}
