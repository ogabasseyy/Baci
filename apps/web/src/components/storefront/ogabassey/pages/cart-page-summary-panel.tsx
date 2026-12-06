import { ArrowRight, ShieldCheck } from 'lucide-react';
import type React from 'react';
import { CartPageNegotiationIcon } from './cart-page-negotiation-icon';

interface CartPageSummaryPanelProps {
  displayCartTotal: number;
  hasNonNegotiableCartItem: boolean;
  hasPriceNegotiation: boolean;
  isSplitPodCart?: boolean;
  podGroupTotal?: number;
  prepaidGroupTotal?: number;
  onCheckoutClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onOpenTotalNegotiation: () => void;
}

export function CartPageSummaryPanel({
  displayCartTotal,
  hasNonNegotiableCartItem,
  hasPriceNegotiation,
  isSplitPodCart = false,
  podGroupTotal = 0,
  prepaidGroupTotal = 0,
  onCheckoutClick,
  onOpenTotalNegotiation,
}: CartPageSummaryPanelProps) {
  return (
    <section
      aria-labelledby="ogabassey-cart-summary-title"
      className="ogabassey-cart-page__summary oga-ticket-card oga-ticket-card--featured"
    >
      <h2 id="ogabassey-cart-summary-title">Order summary</h2>
      {isSplitPodCart && (
        <div className="mb-4 rounded-xl bg-store-primary/10 border border-store-primary/20 p-3 space-y-1.5 text-xs text-store-background-text">
          <p className="font-bold">Combined online checkout (1 delivery fee)</p>
          <div className="flex justify-between text-store-background-text/80">
            <span>Pay on Delivery group</span>
            <span className="font-semibold text-store-background-text">
              ₦{podGroupTotal.toLocaleString()}
            </span>
          </div>
          <div className="flex justify-between text-store-background-text/80">
            <span>Online-only group</span>
            <span className="font-semibold text-store-background-text">
              ₦{prepaidGroupTotal.toLocaleString()}
            </span>
          </div>
          <p className="text-[11px] text-store-background-text/75 pt-1 border-t border-store-primary/20">
            Checking out groups separately applies 2 delivery fees.
          </p>
        </div>
      )}
      <dl className="ogabassey-cart-page__summary-total oga-ticket-divider">
        <dt>Cart total</dt>
        <dd className="oga-ticket-value">₦{(displayCartTotal || 0).toLocaleString()}</dd>
      </dl>
      <button
        type="button"
        onClick={onCheckoutClick}
        className="ogabassey-cart-page__primary"
      >
        {isSplitPodCart ? 'Prepay for All' : 'Proceed to Checkout'}
        <ArrowRight size={18} aria-hidden="true" />
      </button>
      {hasPriceNegotiation && !hasNonNegotiableCartItem && (
        <button
          type="button"
          onClick={onOpenTotalNegotiation}
          className="ogabassey-cart-page__secondary"
        >
          <CartPageNegotiationIcon size={18} />
          Negotiate Total
        </button>
      )}
      <p className="ogabassey-cart-page__secure">
        <ShieldCheck size={16} aria-hidden="true" />
        Secure checkout
      </p>
    </section>
  );
}
