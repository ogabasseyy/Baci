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
    admitted: boolean;
  }>();

  useEffect(() => {
    if (!target) return;
    if (syncStatus === 'pending' || syncStatus === 'retrying') {
      if (!target.admitted) setTarget({ ...target, admitted: true });
      return;
    }
    // The card can commit before the cart provider publishes its next state.
    // An unchanged synced snapshot is not an acknowledgement or a rejection.
    if (
      syncStatus === 'synced' &&
      !target.admitted &&
      count(cart, target.id, target.sku) < target.quantity
    )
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
  useEffect(() => {
    if (!target || target.admitted) return;
    const timer = setTimeout(() => {
      setTarget(undefined);
      notify(
        'I couldn’t confirm that item was saved. Check your cart before trying again.'
      );
    }, 10000);
    return () => clearTimeout(timer);
  }, [target, notify]);
  return {
    saving: Boolean(target),
    track(id: string, sku: string) {
      if (syncStatus === undefined) setIsCartOpen(true);
      else
        setTarget({
          id,
          sku,
          admitted: false,
          quantity: 1 + count(cart, id, sku),
        });
    },
  };
}
