import { router } from 'expo-router';
import { useLayoutEffect, useRef, useState } from 'react';
import { trackCheckoutProgress } from '@/services/checkout-progress';
import { useCartCheckoutRecovery } from './use-cart-checkout-recovery';

export type CartCheckoutGroupTarget = 'pod' | 'prepaid' | 'all';

export function useCartGroupedCheckout({
  isAuthenticated,
  triggerHaptic,
  onRequireIdentity,
  blocked = false,
}: {
  isAuthenticated: boolean;
  triggerHaptic: () => void;
  onRequireIdentity: (continueAsGuest: () => void) => void;
  blocked?: boolean;
}) {
  const [checkoutGroupTarget, setCheckoutGroupTarget] =
    useState<CartCheckoutGroupTarget>('all');
  const pendingCheckoutGroupRef = useRef<CartCheckoutGroupTarget>('all');

  const blockedRef = useRef(blocked);
  useLayoutEffect(() => {
    blockedRef.current = blocked;
  }, [blocked]);

  const { recoverCheckout, isPreparing, isPending } =
    useCartCheckoutRecovery(onReady);

  function onReady() {
    if (blockedRef.current) return;
    const group = pendingCheckoutGroupRef.current;
    const navigate = () => {
      if (blockedRef.current) return;
      if (group === 'all') router.push('/checkout');
      else router.push({ pathname: '/checkout', params: { group } });
    };
    if (isAuthenticated) navigate();
    else onRequireIdentity(() => void recoverCheckout(navigate));
  }

  const handleCheckoutGroup = (group: CartCheckoutGroupTarget) => {
    // A second tap must not retarget a checkout already being prepared.
    if (isPending() || blockedRef.current) return;
    trackCheckoutProgress('checkout_pressed');
    pendingCheckoutGroupRef.current = group;
    setCheckoutGroupTarget(group);
    triggerHaptic();
    void recoverCheckout();
  };

  const handleCheckout = () => handleCheckoutGroup('all');

  return {
    recoverCheckout,
    checkoutGroupTarget,
    isPreparing,
    handleCheckout,
    handleCheckoutGroup,
  };
}
