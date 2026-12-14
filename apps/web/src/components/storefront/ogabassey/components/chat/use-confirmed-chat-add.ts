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
    receipt: () => void;
    confirmed?: boolean;
  }>();

  useEffect(() => {
    if (!target) return;
    if (target.confirmed) {
      setTarget(undefined);
      setIsCartOpen(true);
      return;
    }
    if (syncStatus === 'pending' || syncStatus === 'retrying') {
      if (!target.admitted) setTarget({ ...target, admitted: true });
      return;
    }
    // The card can commit before the cart provider publishes its next state.
    // An unchanged snapshot is not an acknowledgement or a rejection.
    if (
      (syncStatus === 'synced' || syncStatus === 'error') &&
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
  function confirm() {
    setTarget(active => active?.receipt === confirm ? {...active,confirmed:true} : active);
  }
  return {
    confirm,
    saving: Boolean(target),
    track(id: string, sku: string) {
      if (syncStatus === undefined) setIsCartOpen(true);
      else
        setTarget({
          id,
          sku,
          receipt: confirm,
          admitted: false,
          quantity: 1 + count(cart, id, sku),
        });
    },
  };
}
