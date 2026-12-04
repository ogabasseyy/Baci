'use client';

import '@/app/(storefront)/storefront-cart-drawer.css';

import { ShoppingBag, Truck, X } from 'lucide-react';
import Link from 'next/link';
import type React from 'react';
import { useEffect, useId, useRef } from 'react';
import { useCart } from '@/hooks/cart';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { analytics } from '@/lib/analytics';
import { asRoute } from '@/lib/routes';
import { usePayOnDeliveryEligibility } from '../hooks/use-pay-on-delivery-eligibility';
// import { ActionTooltip } from './Tooltip';
import { hasCartMerchantContext } from './cart-sidebar-merchant-context';
import { CartSidebarFooter } from './cart-sidebar-footer';
import { CheckoutIdentityModal } from './CheckoutIdentityModal';
import { useCartCheckout } from './use-cart-checkout';
import { CartSidebarLineItem } from './cart-sidebar-line-item';
import { CartSidebarStyles } from './cart-sidebar-styles';
import { useCartSidebarFocus } from './cart-sidebar-focus';
import {
  deriveCartLineNegotiationProps,
  NegotiationModal,
} from './NegotiationModal';
import { useCartSidebarNegotiation } from './use-cart-sidebar-negotiation';
import { hasStorefrontPriceNegotiation } from '@/lib/storefront-price-negotiation';
import { isProductNegotiable } from '@baci/shared/lib';
import {
  calculateCartTotal,
  isQuizVoucherCartItem,
  sanitizeCartItems,
} from '@/lib/checkout/cart-entitlement-sanitizer';

export const CartSidebar: React.FC = () => {
  const {
    isCartOpen,
    setIsCartOpen,
    cart,
    removeFromCart,
    updateQuantity,
    applyNegotiatedPrice,
    applyCartWideNegotiation,
    clearNegotiatedPrice,
    toggleAssurance,
    merchantSlug: cartMerchantSlug,
  } = useCart();

  // Get merchant context for slug
  const merchantContext = useMerchantSafe();
  const merchant = merchantContext?.merchant;
  const cartMerchantContextMatches = hasCartMerchantContext(
    cartMerchantSlug,
    merchant?.slug
  );
  const basePath =
    cartMerchantSlug && !cartMerchantContextMatches
      ? `/${cartMerchantSlug}`
      : merchantContext?.basePath;
  const negotiationVatRate =
    cartMerchantContextMatches &&
    merchant?.vat_registration_status === 'registered'
      ? (merchant.vat_rate ?? 7.5) / 100
      : 0;

  const hasPriceNegotiation =
    cartMerchantContextMatches && hasStorefrontPriceNegotiation(merchant);

  const displayCart = sanitizeCartItems(cart, hasPriceNegotiation);

  const displayCartTotal = calculateCartTotal(cart, hasPriceNegotiation);

  const hasNonNegotiableCartItem = displayCart.some(
    (item) =>
      !isQuizVoucherCartItem(item) &&
      !isProductNegotiable({ brand: item.brand, name: item.name })
  );

  const { partitioned: podPartitioned } = usePayOnDeliveryEligibility({
    merchantId: merchant?.id,
    merchantSlug: merchant?.slug ?? cartMerchantSlug,
    podMasterEnabled: Boolean(
      isCartOpen &&
        cartMerchantContextMatches &&
        merchant?.feature_settings?.pay_on_delivery_enabled === true
    ),
    currency: merchant?.payout_currency ?? 'NGN',
    items: displayCart,
  });

  const getHref = (path: string) =>
    path.startsWith('http')
      ? path
      : `${basePath || ''}${path === '/' ? '' : path}`;

  const {
    closeCart,
    handleCheckout,
    isCheckoutLoading,
    isIdentityOpen,
    setIsIdentityOpen,
    checkoutError,
  } = useCartCheckout(isCartOpen, setIsCartOpen, getHref('/checkout'));

  const {
    negotiationState,
    handleNegotiationSuccess,
    openItemNegotiation,
    openTotalNegotiation,
    closeNegotiation,
  } = useCartSidebarNegotiation({
    cart,
    cartTotal: displayCartTotal,
    hasNonNegotiableCartItem,
    applyNegotiatedPrice,
    applyCartWideNegotiation,
    clearNegotiatedPrice,
  });

  const titleId = useId();
  const showNegotiation = Boolean(
    negotiationState?.isOpen && cartMerchantContextMatches && merchant?.id
  );
  const hasNestedDialog = isIdentityOpen || showNegotiation;
  const { closeRef, panelRef, lastDrawerFocus, handleKeyDown } =
    useCartSidebarFocus(isCartOpen, hasNestedDialog, closeCart);
  const itemCount = displayCart.reduce(
    (total, item) => total + item.quantity,
    0
  );

  const lastCartView = useRef<string | null>(null);
  useEffect(() => {
    if (!isCartOpen || displayCart.length === 0) {
      lastCartView.current = null;
      return;
    }
    if (isCartOpen && displayCart.length > 0 && cartMerchantContextMatches) {
      const fingerprint = JSON.stringify([
        merchant?.id,
        merchant?.payout_currency ?? 'NGN',
        displayCart
          .map((item) =>
            JSON.stringify([
              item.id,
              item.variantId ?? null,
              item.offerId ?? null,
              item.condition ?? null,
              Object.entries(item.variantAttributes ?? {}).sort(([a], [b]) =>
                a.localeCompare(b)
              ),
              item.selectedColor ?? null,
              item.selectedStorage ?? null,
              item.quantity,
              item.price,
            ])
          )
          .sort(),
      ]);
      if (lastCartView.current === fingerprint) return;
      lastCartView.current = fingerprint;
      const analyticsProducts = displayCart.map((item) => ({
        product: item,
        quantity: item.quantity,
      }));
      analytics.viewCart(analyticsProducts, merchant?.payout_currency ?? 'NGN', {
        merchantId: merchant?.id || '',
      });
    }
  }, [isCartOpen, cart, cartMerchantContextMatches, merchant?.id, merchant?.payout_currency]);

  if (!isCartOpen) return null;

  const handleClose = closeCart;

  return (
    <>
      <CartSidebarStyles />
      <div
        className="ogab-cart-drawer z-80"
        aria-hidden={hasNestedDialog || undefined}
        inert={hasNestedDialog}
      >
        <button
          type="button"
          aria-label="Dismiss cart backdrop"
          tabIndex={-1}
          className="ogab-cart-drawer__backdrop"
          onClick={closeCart}
        />

        <div
          ref={panelRef}
          role="dialog"
          aria-modal={hasNestedDialog ? undefined : true}
          aria-labelledby={titleId}
          className="ogab-cart-drawer__panel"
          onKeyDown={handleKeyDown}
          onFocus={(event) => {
            if (event.target instanceof HTMLElement) {
              lastDrawerFocus.current = event.target;
            }
          }}
        >
          <header className="ogab-cart-drawer__header">
            <span className="ogab-cart-drawer__bag">
              <ShoppingBag aria-hidden="true" size={21} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="ogab-cart-drawer__title">
                Your Cart
              </h2>
              <p className="ogab-cart-drawer__muted text-sm" aria-live="polite">
                {itemCount} {itemCount === 1 ? 'item' : 'items'}
              </p>
            </div>
            <button
              ref={closeRef}
              type="button"
              onClick={closeCart}
              className="ogab-cart-drawer__icon"
              aria-label="Close cart"
            >
              <X aria-hidden="true" size={20} />
            </button>
          </header>

          <div className="ogab-cart-drawer__body">
            {displayCart.length === 0 ? (
              <div className="ogab-cart-drawer__empty">
                <span className="ogab-cart-drawer__bag">
                  <ShoppingBag aria-hidden="true" size={25} />
                </span>
                <h3 className="text-lg font-bold">Your cart is empty</h3>
                <p className="ogab-cart-drawer__muted text-sm">
                  Add an item to your cart and it will appear here.
                </p>
                <button
                  type="button"
                  onClick={closeCart}
                  className="ogab-cart-drawer__secondary"
                >
                  Start Shopping
                </button>
              </div>
            ) : (
              <>
                {podPartitioned.mode === 'split' && (
                    <div className="rounded-xl border border-store-primary/25 bg-store-primary/10 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-store-background-text">
                      <div className="flex items-center gap-2 min-w-0">
                        <Truck
                          size={15}
                          className="text-store-primary shrink-0"
                          aria-hidden="true"
                        />
                        <span className="font-medium truncate">
                          {podPartitioned.podItems.length}{' '}
                          {podPartitioned.podItems.length === 1
                            ? 'item qualifies'
                            : 'items qualify'}{' '}
                          for Pay on Delivery
                        </span>
                      </div>
                      <Link
                        href={asRoute(getHref('/cart'))}
                        onClick={closeCart}
                        className="font-bold text-store-primary hover:underline shrink-0"
                      >
                        Split in Cart
                      </Link>
                    </div>
                  )}
                <ul className="ogab-cart-drawer__lines">
                  {displayCart.map((item) => (
                    <li key={item.cartItemId}>
                      <CartSidebarLineItem
                        item={item}
                        basePath={basePath}
                        hasPriceNegotiation={hasPriceNegotiation}
                        cartMerchantContextMatches={cartMerchantContextMatches}
                        merchantSlug={merchant?.slug}
                        shippingInsuranceEnabled={
                          merchant?.feature_settings?.shipping_insurance_enabled
                        }
                        onRemove={(id) => {
                          closeRef.current?.focus();
                          removeFromCart(id);
                        }}
                        onUpdateQuantity={updateQuantity}
                        onNegotiate={openItemNegotiation}
                        onToggleAssurance={toggleAssurance}
                      />
                    </li>
                  ))}
                </ul>

              </>
            )}
          </div>

          {/* Cart totals; delivery costs are handled in checkout. */}
          {displayCart.length > 0 && (
            <CartSidebarFooter
              total={displayCartTotal}
              hasPriceNegotiation={hasPriceNegotiation}
              hasNonNegotiableCartItem={hasNonNegotiableCartItem}
              isCheckoutLoading={isCheckoutLoading}
              checkoutError={checkoutError}
              cartHref={asRoute(getHref('/cart'))}
              onNegotiateTotal={openTotalNegotiation}
              onCheckout={handleCheckout}
              onClose={handleClose}
            />
          )}
        </div>
      </div>

      <CheckoutIdentityModal
        isOpen={isIdentityOpen}
        onClose={() => setIsIdentityOpen(false)}
        checkoutUrl={getHref('/checkout')}
        onProceed={closeCart}
      />
      {/* Negotiation Modal — only render when merchant context is available */}
      {negotiationState && cartMerchantContextMatches && merchant?.id && (
        <NegotiationModal
          isOpen={negotiationState.isOpen}
          onClose={closeNegotiation}
          productName={negotiationState.name}
          currentPrice={negotiationState.currentPrice}
          vatRate={negotiationVatRate}
          onSuccess={handleNegotiationSuccess}
          type={negotiationState.type}
          merchantId={merchant.id}
          cart={cart}
          {...(negotiationState.type === 'single' && negotiationState.item
            ? deriveCartLineNegotiationProps(negotiationState.item)
            : {})}
        />
      )}
    </>
  );
};
