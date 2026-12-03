import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { useCartCheckoutRecovery } from './use-cart-checkout-recovery';

export type CartCheckoutGroupTarget = 'pod' | 'prepaid' | 'all';

export function useCartGroupedCheckout({
  isAuthenticated,
  triggerHaptic,
  onRequireIdentity,
}: {
  isAuthenticated: boolean;
  triggerHaptic: () => void;
  onRequireIdentity: () => void;
}) {
  const [checkoutGroupTarget, setCheckoutGroupTarget] =
    useState<CartCheckoutGroupTarget>('all');
  const pendingCheckoutGroupRef = useRef<CartCheckoutGroupTarget>('all');

  const { recoverCheckout, isPreparing } = useCartCheckoutRecovery(() => {
    const group = pendingCheckoutGroupRef.current;
    if (isAuthenticated) {
      if (group !== 'all') {
        router.push({ pathname: '/checkout', params: { group } });
      } else {
        router.push('/checkout');
      }
    } else {
      onRequireIdentity();
    }
  });

  const handleCheckoutGroup = (group: CartCheckoutGroupTarget) => {
    pendingCheckoutGroupRef.current = group;
    setCheckoutGroupTarget(group);
    triggerHaptic();
    void recoverCheckout();
  };

  const handleCheckout = () => handleCheckoutGroup('all');

  return {
    checkoutGroupTarget,
    isPreparing,
    handleCheckout,
    handleCheckoutGroup,
  };
}
