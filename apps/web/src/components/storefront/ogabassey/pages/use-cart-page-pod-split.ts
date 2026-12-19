'use client';

import { trackCheckoutProgress } from '@/lib/posthog/checkout-progress';
import type { PayOnDeliveryGroupSummary } from '@baci/shared/contracts';
import type React from 'react';
import { useEffect, useState } from 'react';
import type {
  AddToCartOptions,
  AddToCartOutcome,
  CartItem,
} from '@/hooks/cart/cart-types';
import { calculateCartTotal } from '@/lib/checkout/cart-entitlement-sanitizer';
import type { Product } from '@/lib/products';
import { asRoute } from '@/lib/routes';
import { usePayOnDeliveryEligibility } from '../hooks/use-pay-on-delivery-eligibility';

export interface CartPagePodSplitController {
  isSplitPodCart: boolean;
  podItems: CartItem[];
  prepaidItems: CartItem[];
  podGroupTotal: number;
  prepaidGroupTotal: number;
  podGroupSummary: PayOnDeliveryGroupSummary | null;
  checkoutTargetUrl: string;
  removedOnlineItems: CartItem[] | null;
  undoError: string | null;
  startCheckout: (
    event: React.MouseEvent,
    group?: 'pod' | 'prepaid' | 'all'
  ) => void;
  handleRemoveOnlineItems: () => void;
  handleUndoRemoveOnlineItems: () => void;
}

export function useCartPagePodSplit({
  basePath,
  currency,
  displayCart,
  hasPriceNegotiation,
  merchantId,
  merchantSlug,
  podMasterEnabled,
  addToCart,
  removeFromCart,
  onOpenIdentityModal,
  onNavigate,
  isAuthenticated,
}: {
  basePath: string;
  currency?: string | null;
  displayCart: CartItem[];
  hasPriceNegotiation: boolean;
  merchantId?: string | null;
  merchantSlug?: string | null;
  podMasterEnabled: boolean;
  addToCart?: (
    product: Product,
    quantity?: number,
    options?: AddToCartOptions
  ) => AddToCartOutcome;
  removeFromCart: (cartItemId: string) => void;
  onOpenIdentityModal: () => void;
  onNavigate: (route: ReturnType<typeof asRoute>) => void;
  isAuthenticated: boolean;
}): CartPagePodSplitController {
  const { eligibility, partitioned } = usePayOnDeliveryEligibility({
    merchantId,
    merchantSlug,
    podMasterEnabled,
    currency: currency ?? 'NGN',
    items: displayCart,
  });

  const isSplitPodCart = partitioned.mode === 'split';
  const podGroupTotal = isSplitPodCart
    ? calculateCartTotal(partitioned.podItems, hasPriceNegotiation)
    : 0;
  const prepaidGroupTotal = isSplitPodCart
    ? calculateCartTotal(partitioned.prepaidItems, hasPriceNegotiation)
    : 0;

  const [checkoutTargetUrl, setCheckoutTargetUrl] = useState(
    `${basePath}/checkout`
  );
  const [removedOnlineItems, setRemovedOnlineItems] = useState<
    CartItem[] | null
  >(null);
  const [undoError, setUndoError] = useState<string | null>(null);

  useEffect(() => {
    if (!removedOnlineItems || removedOnlineItems.length === 0 || undoError) {
      return;
    }
    const timer = setTimeout(() => {
      setRemovedOnlineItems(null);
    }, 6000);
    return () => clearTimeout(timer);
  }, [removedOnlineItems, undoError]);

  const startCheckout = (
    event: React.MouseEvent,
    group: 'pod' | 'prepaid' | 'all' = 'all'
  ) => {
    event.preventDefault();
    trackCheckoutProgress('checkout_pressed');
    const targetUrl =
      group === 'all'
        ? `${basePath}/checkout`
        : `${basePath}/checkout?group=${group}`;
    if (isAuthenticated) {
      onNavigate(asRoute(targetUrl));
    } else {
      setCheckoutTargetUrl(targetUrl);
      onOpenIdentityModal();
    }
  };

  const handleRemoveOnlineItems = () => {
    if (partitioned.prepaidItems.length === 0) return;
    const snapshot = [...partitioned.prepaidItems];
    setRemovedOnlineItems(snapshot);
    setUndoError(null);
    for (const item of snapshot) {
      removeFromCart(item.cartItemId);
    }
  };

  const handleUndoRemoveOnlineItems = () => {
    if (!removedOnlineItems || removedOnlineItems.length === 0) return;
    const failedItems: CartItem[] = [];
    for (const item of removedOnlineItems) {
      const outcome = addToCart?.(item, item.quantity, {
        variantId: item.variantId,
        variantAttributes: item.variantAttributes,
        color: item.selectedColor,
        colorValue: item.selectedColorValue,
        secondaryColor: item.secondaryColor,
        secondaryColorValue: item.secondaryColorValue,
        storage: item.selectedStorage,
        condition: item.condition,
        offerId: item.offerId,
        hasAssurance: item.hasAssurance,
        quizAwardId: item.quizAwardId,
        quizVoucherToken: item.quizVoucherToken,
      });
      if (outcome === 'rejected') {
        failedItems.push(item);
      }
    }
    if (failedItems.length > 0) {
      setRemovedOnlineItems(failedItems);
      setUndoError(
        `${failedItems.length} ${failedItems.length === 1 ? 'item could' : 'items could'} not be restored (stock or availability changed).`
      );
      return;
    }
    setRemovedOnlineItems(null);
    setUndoError(null);
  };

  return {
    isSplitPodCart,
    podItems: partitioned.podItems,
    prepaidItems: partitioned.prepaidItems,
    podGroupTotal,
    prepaidGroupTotal,
    podGroupSummary: eligibility?.podGroupSummary ?? null,
    checkoutTargetUrl,
    removedOnlineItems,
    undoError,
    startCheckout,
    handleRemoveOnlineItems,
    handleUndoRemoveOnlineItems,
  };
}
