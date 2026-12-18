'use client';

import { ArrowRight, Calculator } from 'lucide-react';
import Link from 'next/link';
import type { Route } from 'next';
import { CartSidebarTotal } from './cart-sidebar-total';

export function CartSidebarFooter({
  total,
  hasPriceNegotiation,
  hasNonNegotiableCartItem,
  isCheckoutLoading,
  checkoutError,
  cartHref,
  onNegotiateTotal,
  onCheckout,
  onClose,
}: {
  total: number;
  hasPriceNegotiation: boolean;
  hasNonNegotiableCartItem: boolean;
  isCheckoutLoading: boolean;
  checkoutError?: string | null;
  cartHref: Route;
  onNegotiateTotal: () => void;
  onCheckout: () => void;
  onClose: () => void;
}) {
  return (
    <div className="ogab-cart-drawer__footer">
      <CartSidebarTotal total={total} />

      {/* Negotiate Total Button */}
      {hasPriceNegotiation && !hasNonNegotiableCartItem && (
        <button
          type="button"
          onClick={onNegotiateTotal}
          className="ogab-cart-drawer__secondary"
        >
          <Calculator
            size={18}
            aria-hidden="true"
            className="ogab-cart-drawer__accent"
          />
          Negotiate Total Amount
        </button>
      )}

      <div>
      <button
        type="button"
        onClick={onCheckout}
        disabled={isCheckoutLoading}
        className="ogab-cart-drawer__checkout"
        aria-label={isCheckoutLoading ? 'Opening checkout' : undefined}
      >
        {isCheckoutLoading ? (
          <div className="size-5 rounded-full border-2 border-white/30 border-t-white motion-safe:animate-spin" />
        ) : (
          <>
            Proceed to Checkout
            <ArrowRight size={18} aria-hidden="true" />
          </>
        )}
      </button>
        {checkoutError && (
          <p
            role="alert"
            className="text-xs text-[var(--store-danger-text,hsl(var(--destructive)))] font-medium text-center mt-2"
          >
            {checkoutError}
          </p>
        )}
      </div>

      <div className="text-center">
        <Link
          href={cartHref}
          onClick={onClose}
          className="ogab-cart-drawer__muted inline-flex min-h-11 items-center justify-center px-4 text-sm font-semibold underline-offset-4 hover:underline"
        >
          View Full Cart
        </Link>
      </div>
    </div>
  );
}
