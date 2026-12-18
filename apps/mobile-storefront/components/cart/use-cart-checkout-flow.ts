import { useIsFocused } from 'expo-router';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useCheckoutIdentityOverlay } from '@/components/checkout/checkout-identity/useCheckoutIdentityOverlay';
import { useCartCheckoutIdentityRecovery } from './use-cart-checkout-identity-recovery';
import { useCartGroupedCheckout } from './use-cart-grouped-checkout';

export function useCartCheckoutFlow({
  isAuthenticated,
  isPriceChangeVisible,
  hasCart = true,
  triggerHaptic = () => undefined,
}: {
  isAuthenticated: boolean;
  isPriceChangeVisible: boolean;
  hasCart?: boolean;
  triggerHaptic?: () => void;
}) {
  const {
    isOpen: isIdentityModalOpen,
    open: openCheckoutIdentity,
    close: closeCheckoutIdentity,
  } = useCheckoutIdentityOverlay();
  const isRouteFocused = useIsFocused();
  const ownsIdentityModal = useRef(false);
  const closeIdentityModalRef = useRef(closeCheckoutIdentity);

  useLayoutEffect(() => {
    closeIdentityModalRef.current = closeCheckoutIdentity;
  }, [closeCheckoutIdentity]);

  useEffect(
    () => () => {
      if (!ownsIdentityModal.current) return;
      ownsIdentityModal.current = false;
      closeIdentityModalRef.current();
    },
    []
  );

  useEffect(() => {
    if (!isIdentityModalOpen) {
      ownsIdentityModal.current = false;
      return;
    }
    // Only the Cart route that opened the global sheet may close it. Other
    // mounted Cart routes can be unfocused while this owner is still active.
    if (ownsIdentityModal.current && (!isRouteFocused || !hasCart)) {
      ownsIdentityModal.current = false;
      closeCheckoutIdentity();
    }
  }, [closeCheckoutIdentity, hasCart, isIdentityModalOpen, isRouteFocused]);

  const { recoverCheckout, isPreparing, handleCheckout, handleCheckoutGroup } =
    useCartGroupedCheckout({
      isAuthenticated,
      triggerHaptic,
      blocked: isPriceChangeVisible || !hasCart,
      onRequireIdentity: showIdentity,
    });
  const onCheckoutIdentityVerified = useCartCheckoutIdentityRecovery(
    isAuthenticated,
    recoverCheckout,
    isRouteFocused
  );

  function showIdentity(continueAsGuest: () => void) {
    ownsIdentityModal.current = true;
    openCheckoutIdentity(onCheckoutIdentityVerified, continueAsGuest);
  }

  return {
    isIdentityModalOpen,
    isPreparing,
    handleCheckout,
    handleCheckoutGroup,
  };
}
