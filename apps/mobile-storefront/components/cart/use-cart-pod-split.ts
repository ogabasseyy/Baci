import type { PayOnDeliveryGroupSummary } from '@baci/shared/contracts';
import { useEffect, useState } from 'react';
import { useMerchantPaymentSettings } from '@/hooks/useMerchantPaymentSettings';
import { usePayOnDeliveryEligibility } from '@/hooks/usePayOnDeliveryEligibility';
import { getCartItemEffectivePrice } from '@/lib/cart-pricing';
import type { CartItem } from '@/stores/cart-store';

function computeGroupTotal(items: readonly CartItem[]): number {
  return items.reduce((sum, item) => {
    const unitPrice = getCartItemEffectivePrice(item);
    const lineTotal = unitPrice * item.quantity;
    const assurance = item.hasAssurance
      ? Math.round(lineTotal * (item.assuranceRate ?? 0.05))
      : 0;
    return sum + lineTotal + assurance;
  }, 0);
}

export interface CartPodSplitState {
  isSplitPodCart: boolean;
  podItems: CartItem[];
  prepaidItems: CartItem[];
  podGroupTotal: number;
  prepaidGroupTotal: number;
  podGroupSummary: PayOnDeliveryGroupSummary | null;
  removedOnlineItemsCount: number;
  removeOnlineItems: () => void;
  undoRemoveOnlineItems: () => void;
}

export function useCartPodSplit({
  items,
  addItem,
  removeItem,
  currency,
}: {
  items: CartItem[];
  addItem?: (item: Omit<CartItem, 'id'>) => void;
  removeItem: (itemId: string) => void;
  currency?: string | null;
}): CartPodSplitState {
  const { data: paymentSettings } = useMerchantPaymentSettings();
  const podMasterEnabled = paymentSettings?.pay_on_delivery_enabled === true;
  const { eligibility, partitioned } = usePayOnDeliveryEligibility({
    podMasterEnabled,
    currency,
    items,
  });

  const [removedOnlineItems, setRemovedOnlineItems] = useState<
    CartItem[] | null
  >(null);

  useEffect(() => {
    if (!removedOnlineItems || removedOnlineItems.length === 0) return;
    const timer = setTimeout(() => {
      setRemovedOnlineItems(null);
    }, 6000);
    return () => clearTimeout(timer);
  }, [removedOnlineItems]);

  const isSplitPodCart = partitioned.mode === 'split';
  const podGroupTotal = isSplitPodCart
    ? computeGroupTotal(partitioned.podItems)
    : 0;
  const prepaidGroupTotal = isSplitPodCart
    ? computeGroupTotal(partitioned.prepaidItems)
    : 0;

  const removeOnlineItems = () => {
    if (partitioned.prepaidItems.length === 0) return;
    const snapshot = [...partitioned.prepaidItems];
    setRemovedOnlineItems(snapshot);
    for (const item of snapshot) {
      removeItem(item.id);
    }
  };

  const undoRemoveOnlineItems = () => {
    if (!removedOnlineItems || removedOnlineItems.length === 0) return;
    for (const { id: _ignoredId, ...rest } of removedOnlineItems) {
      addItem?.(rest);
    }
    setRemovedOnlineItems(null);
  };

  return {
    isSplitPodCart,
    podItems: partitioned.podItems,
    prepaidItems: partitioned.prepaidItems,
    podGroupTotal,
    prepaidGroupTotal,
    podGroupSummary: eligibility?.podGroupSummary ?? null,
    removedOnlineItemsCount: removedOnlineItems?.length ?? 0,
    removeOnlineItems,
    undoRemoveOnlineItems,
  };
}
