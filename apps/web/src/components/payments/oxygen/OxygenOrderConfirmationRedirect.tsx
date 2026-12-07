'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useRef } from 'react';
import { useCartSafe } from '@/hooks/cart';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { asRoute } from '@/lib/routes';
import { OxygenOrderConfirmationContext } from './OxygenPaymentSurfaceContext';
import { cleanupOxygenCompletedCheckout } from './oxygen-checkout-cleanup';

/** Navigation only: confirmed activation never writes payment or settlement state. */
export function OxygenOrderConfirmationRedirect({
  orderId,
  merchantId,
  merchantSlug,
  payForMeToken,
  children,
}: {
  orderId: string;
  merchantId?: string;
  merchantSlug: string;
  payForMeToken?: string | null;
  children: ReactNode;
}) {
  const router = useRouter();
  const merchant = useMerchantSafe();
  const cart = useCartSafe();
  const navigated = useRef<string | null>(null);
  const waitingForCart = useRef(false);
  useEffect(() => {
    if (waitingForCart.current && (!cart || cart.isHydrated)) {
      waitingForCart.current = false;
      complete();
    }
  });
  function complete() {
    if (navigated.current === orderId) return;
    if (!payForMeToken && cart && !cart.isHydrated) {
      waitingForCart.current = true;
      return;
    }
    navigated.current = orderId;
    if (!payForMeToken && merchantId)
      void cleanupOxygenCompletedCheckout(orderId, merchantId, {
        merchantSlug,
        cart,
      });
    const rawBasePath =
      merchant?.basePath ?? `/${encodeURIComponent(merchantSlug)}`;
    const basePath = rawBasePath === '/' ? '' : rawBasePath;
    if (payForMeToken) {
      router.replace(
        asRoute(`${basePath}/pay-for-me/${encodeURIComponent(payForMeToken)}`)
      );
      return;
    }
    const query = new URLSearchParams({ orderId, type: 'oxygen' });
    router.replace(asRoute(`${basePath}/order-success?${query.toString()}`));
  }
  return (
    <OxygenOrderConfirmationContext.Provider value={complete}>
      {children}
    </OxygenOrderConfirmationContext.Provider>
  );
}
