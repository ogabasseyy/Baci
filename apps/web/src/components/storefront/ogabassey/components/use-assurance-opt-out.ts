import { useState } from 'react';
import type { CartItem } from '@/hooks/cart';
import type { Product } from '@/lib/products';

interface UseAssuranceOptOutParams {
  displayCart: readonly CartItem[];
  cart: readonly CartItem[];
  merchantId?: string;
  toggleAssurance?: (cartItemId: string) => void;
  addToCart?: (product: Product, quantity?: number) => void;
}

/** Coordinates the Assurance opt-out modal state for cart views. */
export function useAssuranceOptOut({
  displayCart,
  cart,
  merchantId,
  toggleAssurance,
  addToCart,
}: UseAssuranceOptOutParams) {
  const [pendingOptOutItem, setPendingOptOutItem] = useState<CartItem | null>(
    null
  );

  const handleToggleAssurance = (cartItemId: string) => {
    const target = displayCart.find((line) => line.cartItemId === cartItemId);
    if (target?.hasAssurance) {
      setPendingOptOutItem(target);
      return;
    }
    toggleAssurance?.(cartItemId);
  };

  return {
    isOpen: Boolean(pendingOptOutItem),
    handleToggleAssurance,
    modalProps: {
      isOpen: Boolean(pendingOptOutItem),
      itemName: pendingOptOutItem?.name ?? 'this device',
      merchantId,
      existingCartProductIds: cart.map((line) => line.id),
      onKeepAssurance: () => setPendingOptOutItem(null),
      onConfirmOptOut: () => {
        if (pendingOptOutItem) {
          toggleAssurance?.(pendingOptOutItem.cartItemId);
        }
        setPendingOptOutItem(null);
      },
      onAddAccessory: (product: Product) => addToCart?.(product, 1),
    },
  };
}
