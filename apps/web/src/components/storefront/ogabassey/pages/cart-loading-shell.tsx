import { ShoppingBag } from 'lucide-react';
import { cartPageStyles } from './cart-page-styles';

interface CartLoadingShellProps {
  statusText?: string;
}

/**
 * Shared SSR + client-hydration shell for the cart route so first paint shows
 * the themed Cart heading and layout immediately instead of an empty blank screen.
 */
export function CartLoadingShell({
  statusText = 'Loading your cart…',
}: CartLoadingShellProps) {
  return (
    <div className="ogabassey-cart-page">
      <style href="ogabassey-cart-page" precedence="high">
        {cartPageStyles}
      </style>
      <div className="ogabassey-cart-page__content">
        <header className="ogabassey-cart-page__header">
          <div className="ogabassey-cart-page__bag" aria-hidden="true">
            <ShoppingBag size={24} />
          </div>
          <h1>Cart</h1>
        </header>

        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-center gap-2 text-sm text-store-background-text/65"
        >
          <span
            aria-hidden="true"
            className="inline-block size-4 animate-spin rounded-full border-2 border-store-background-text/20 border-t-(--store-primary)"
          />
          <span>{statusText}</span>
        </div>

        <div className="ogabassey-cart-page__layout" aria-hidden="true">
          <div className="ogabassey-cart-page__items">
            {[0, 1].map((item) => (
              <div key={item} className="ogabassey-cart-page__line">
                <div className="ogabassey-cart-page__line-main">
                  <div className="ogabassey-cart-page__image animate-pulse" />
                  <div className="ogabassey-cart-page__details space-y-2.5">
                    <div className="h-5 w-3/4 max-w-64 animate-pulse rounded bg-store-background-text/10" />
                    <div className="h-4 w-1/2 max-w-40 animate-pulse rounded bg-store-background-text/10" />
                    <div className="h-6 w-28 animate-pulse rounded bg-store-background-text/10" />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <aside className="ogabassey-cart-page__summary">
            <div className="mb-4 h-6 w-36 animate-pulse rounded bg-store-background-text/10" />
            <div className="space-y-3">
              <div className="h-4 w-full animate-pulse rounded bg-store-background-text/10" />
              <div className="h-4 w-5/6 animate-pulse rounded bg-store-background-text/10" />
              <div className="h-11 w-full animate-pulse rounded-xl bg-store-background-text/10" />
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
