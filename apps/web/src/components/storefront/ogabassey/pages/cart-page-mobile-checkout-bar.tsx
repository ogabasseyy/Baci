import { ArrowRight } from 'lucide-react';
import type React from 'react';
import { useRef } from 'react';
import { useChatwootLauncherClearance } from '../../use-chatwoot-launcher-clearance';
import { CartPageNegotiationIcon } from './cart-page-negotiation-icon';

interface CartPageMobileCheckoutBarProps {
  displayCartTotal: number;
  hasNonNegotiableCartItem: boolean;
  hasPriceNegotiation: boolean;
  isSplitPodCart?: boolean;
  onCheckoutClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onOpenTotalNegotiation: () => void;
}

export function CartPageMobileCheckoutBar({
  displayCartTotal,
  hasNonNegotiableCartItem,
  hasPriceNegotiation,
  isSplitPodCart = false,
  onCheckoutClick,
  onOpenTotalNegotiation,
}: CartPageMobileCheckoutBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  // The Chatwoot launcher lifts itself above this bar while it shows.
  useChatwootLauncherClearance(barRef);

  return (
    <div ref={barRef} className="ogabassey-cart-page__mobile-checkout">
      {hasPriceNegotiation && !hasNonNegotiableCartItem && (
        <button
          type="button"
          onClick={onOpenTotalNegotiation}
          className="ogabassey-cart-page__secondary"
          aria-label="Bulk Negotiate"
          title="Bulk Negotiate"
        >
          <CartPageNegotiationIcon size={18} />
          <span>Negotiate</span>
        </button>
      )}

      <button
        type="button"
        onClick={onCheckoutClick}
        className="ogabassey-cart-page__primary"
      >
        <span>{isSplitPodCart ? 'Prepay for All' : 'Checkout'}</span>
        <span aria-hidden="true">·</span>
        <span>₦{(displayCartTotal || 0).toLocaleString()}</span>
        <ArrowRight size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
