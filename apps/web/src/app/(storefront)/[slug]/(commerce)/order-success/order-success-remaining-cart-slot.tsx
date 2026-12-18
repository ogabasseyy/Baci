'use client';

import { CheckoutRemainingCartBanner } from '@/app/(storefront)/[slug]/(commerce)/checkout/success/checkout-remaining-cart-banner';
import { useCartSafe } from '@/hooks/cart';

export function OrderSuccessRemainingCartSlot({
  getHref,
  show,
}: {
  getHref: (path: string) => string;
  show: boolean;
}) {
  const cartContext = useCartSafe();
  const remainingCount = cartContext?.cart.length ?? 0;

  if (!show || remainingCount <= 0) {
    return null;
  }

  return (
    <div className="mb-6 text-left">
      <CheckoutRemainingCartBanner
        remainingCount={remainingCount}
        getHref={getHref}
      />
    </div>
  );
}
