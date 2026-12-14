import { useEffect, useState } from 'react';
import type { CartItem, SharedCartSyncStatus } from '@/hooks/cart/cart-types';

// A synchronous add outcome admits a command. Only a reconciled line is ready
// for navigation. Legacy carts have no server queue.
function count(cart: CartItem[], id: string, sku: string) {
  return cart
    .filter((line) => line.id === id && line.variantId === sku)
    .reduce((sum, line) => sum + line.quantity, 0);
}
export function useConfirmedChatAdd(
  {
    cart: display,
    ownCart: cart = display,
    syncStatus,
    setIsCartOpen,
  }: {
    cart: CartItem[];
    ownCart?: CartItem[];
    syncStatus?: SharedCartSyncStatus;
    setIsCartOpen: (open: boolean) => void;
  },
  notify: (text: string) => void
) {
  const [target, setTarget] = useState<{
    id: string;
    sku: string;
    quantity: number;
  }>();

  useEffect(() => {
    if (!target || syncStatus === 'pending' || syncStatus === 'retrying')
      return;
    setTarget(undefined);

    if (
      syncStatus === 'synced' &&
      count(cart, target.id, target.sku) >= target.quantity
    )
      setIsCartOpen(true);
    else
      notify(
        'I couldn’t confirm that item was saved. Check your cart before trying again.'
      );
  }, [target, cart, syncStatus, notify, setIsCartOpen]);
  return {
    saving: Boolean(target),
    track(id: string, sku: string) {
      if (syncStatus === undefined) setIsCartOpen(true);
      else setTarget({ id, sku, quantity: 1 + count(cart, id, sku) });
    },
  };
}
