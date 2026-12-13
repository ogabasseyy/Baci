'use client';
// Migrated from temp-source/components/CartPage.tsx
import { useRouter } from 'next/navigation';
import type React from 'react';
import { useState } from 'react';
import { useAuthSafe } from '@/contexts/auth-context';
import { type CartItem, useCart } from '@/hooks/cart';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { resolveStorefrontConditionLabelPreset } from '@/lib/storefront-brand-settings';
import { hasStorefrontPriceNegotiation } from '@/lib/storefront-price-negotiation';
import {
  calculateCartTotal,
  isQuizVoucherCartItem,
  sanitizeCartItems,
} from '@/lib/checkout/cart-entitlement-sanitizer';
import { getStorefrontProductHref } from '@/lib/storefront-product-href';
import { isProductNegotiable } from '@baci/shared/lib';
import { AssuranceOptOutModal } from '../components/AssuranceOptOutModal';
import { CheckoutIdentityModal } from '../components/CheckoutIdentityModal';
import {
  deriveCartLineNegotiationProps,
  NegotiationModal,
} from '../components/NegotiationModal';
import { cleanUsableImage } from '../components/category-recent-carousel-images';
import { runCartTotalNegotiation } from '../lib/cart-total-negotiation';
import { CartInFeedAd } from './cart-in-feed-ad';
import { CartPageEmptySection } from './cart-page-empty-section';
import { CartPageHeader } from './cart-page-header';
import { CartPageLineItem } from './cart-page-line-item';
import { CartPageMobileCheckoutBar } from './cart-page-mobile-checkout-bar';
import { CartPageNegotiationModeDialog } from './cart-page-negotiation-mode-dialog';
import {
  CartPagePodSplitView,
  CartRemovedOnlineNotice,
} from './cart-page-pod-split-view';
import { cartPageStyles } from './cart-page-styles';
import { CartPageSummaryPanel } from './cart-page-summary-panel';
import { useCartPagePodSplit } from './use-cart-page-pod-split';

interface NegotiationState {
  isOpen: boolean;
  type: 'single' | 'total';
  item?: CartItem;
  currentPrice: number;
  name: string;
}

interface CartPageProps {
  vatEnabled?: boolean;
  vatRate?: number;
}

export const CartPage: React.FC<CartPageProps> = ({
  vatEnabled = false,
  vatRate = 7.5,
}) => {
  const cartState = useCart();
  const { cart, removeFromCart, updateQuantity, toggleAssurance, merchantSlug } =
    cartState;

  const merchantContext = useMerchantSafe();
  const user = useAuthSafe()?.user;
  const merchant = merchantContext?.merchant;
  const settings = merchant?.feature_settings;
  const basePath =
    merchantContext?.basePath ?? `/${merchantSlug || 'ogabassey'}`;
  const negotiationVatRate =
    merchant?.vat_registration_status === 'registered'
      ? (merchant.vat_rate ?? vatRate) / 100
      : vatEnabled
        ? vatRate / 100
        : 0;
  const hasPriceNegotiation = hasStorefrontPriceNegotiation(merchant);
  const displayCart = sanitizeCartItems(cart, hasPriceNegotiation);
  const displayCartTotal = calculateCartTotal(cart, hasPriceNegotiation);
  const hasNonNegotiableCartItem = displayCart.some(
    (item) =>
      !isQuizVoucherCartItem(item) &&
      !isProductNegotiable({ brand: item.brand, name: item.name })
  );

  const [negotiationState, setNegotiationState] =
    useState<NegotiationState | null>(null);
  const [isIdentityModalOpen, setIsIdentityModalOpen] = useState(false);
  const [showNegotiateWarning, setShowNegotiateWarning] = useState(false);
  const [pendingNegotiateItem, setPendingNegotiateItem] =
    useState<CartItem | null>(null);
  const [pendingOptOutItem, setPendingOptOutItem] = useState<CartItem | null>(
    null
  );
  const router = useRouter();
  const podSplit = useCartPagePodSplit({
    basePath,
    currency: merchant?.payout_currency,
    displayCart,
    hasPriceNegotiation,
    merchantId: merchant?.id,
    merchantSlug: merchant?.slug ?? merchantSlug,
    podMasterEnabled: settings?.pay_on_delivery_enabled === true,
    addToCart: cartState.addToCart,
    removeFromCart,
    onOpenIdentityModal: () => setIsIdentityModalOpen(true),
    onNavigate: (route) => router.push(route),
    isAuthenticated: Boolean(user),
  });

  const handleNegotiationSuccess = (finalPrice: number) => {
    if (!negotiationState) return;
    if (negotiationState.type === 'single' && negotiationState.item) {
      const newUnitPrice = finalPrice / negotiationState.item.quantity;
      cartState.applyNegotiatedPrice?.(
        negotiationState.item.cartItemId,
        newUnitPrice
      );
    } else if (negotiationState.type === 'total') {
      cartState.applyCartWideNegotiation?.(finalPrice);
    }
  };

  const actuallyOpenItemNegotiation = (item: CartItem) => {
    const currentTotal = (item.negotiatedPrice || item.price || 0) * item.quantity;
    setNegotiationState({
      isOpen: true,
      type: 'single',
      item,
      currentPrice: currentTotal,
      name: item.quantity > 1 ? `${item.name} (x${item.quantity})` : item.name,
    });
    setShowNegotiateWarning(false);
    setPendingNegotiateItem(null);
  };

  const openItemNegotiation = (item: CartItem) => {
    if (!isProductNegotiable({ brand: item.brand, name: item.name })) return;
    if (displayCart.some((entry) => (entry.cartDiscount ?? 0) > 0)) {
      alert(
        'You already have a bulk discount applied. Remove it before negotiating items individually.'
      );
      return;
    }
    if (displayCart.some((entry) => entry.negotiatedPrice != null)) {
      actuallyOpenItemNegotiation(item);
      return;
    }
    setPendingNegotiateItem(item);
    setShowNegotiateWarning(true);
  };

  const openTotalNegotiation = () => {
    if (hasNonNegotiableCartItem) return;
    runCartTotalNegotiation({
      cart,
      fallbackTotal: displayCartTotal,
      clearNegotiatedPrice: cartState.clearNegotiatedPrice,
      confirmReset: () =>
        window.confirm(
          'Negotiating your whole cart will clear the prices you negotiated on individual items. Reset them and continue?'
        ),
      openBulk: (currentPrice) =>
        setNegotiationState({
          isOpen: true,
          type: 'total',
          currentPrice,
          name: 'Entire Cart',
        }),
    });
  };

  const handleCheckoutClick = (e: React.MouseEvent) =>
    podSplit.startCheckout(e, 'all');

  const renderCartLineItem = (
    item: CartItem,
    index: number,
    isFirstItem = false
  ) => (
    <CartPageLineItem
      key={item.cartItemId || `${item.id}-${index}`}
      conditionPreset={
        merchant ? resolveStorefrontConditionLabelPreset(merchant) : undefined
      }
      hasPriceNegotiation={hasPriceNegotiation}
      isFirstItem={isFirstItem}
      item={item}
      merchantSlug={merchantSlug ?? undefined}
      onOpenItemNegotiation={openItemNegotiation}
      onRemove={removeFromCart}
      onToggleAssurance={(cartItemId) => {
        const target = displayCart.find(
          (line) => line.cartItemId === cartItemId
        );
        if (target?.hasAssurance) {
          setPendingOptOutItem(target);
        } else {
          toggleAssurance?.(cartItemId);
        }
      }}
      onUpdateQuantity={updateQuantity}
      productHref={getStorefrontProductHref(item, basePath)}
      shippingInsuranceEnabled={Boolean(settings?.shipping_insurance_enabled)}
    />
  );

  return (
    <div className="ogabassey-cart-page">
      <style href="ogabassey-cart-page" precedence="high">
        {cartPageStyles}
      </style>
      <div className="ogabassey-cart-page__content">
        <CartPageHeader cartCount={displayCart.length} />

        <CartRemovedOnlineNotice
          removedCount={podSplit.removedOnlineItems?.length ?? 0}
          undoError={podSplit.undoError}
          onUndo={podSplit.handleUndoRemoveOnlineItems}
        />

        {displayCart.length === 0 ? (
          <CartPageEmptySection basePath={basePath || '/'} />
        ) : (
          <div className="ogabassey-cart-page__layout">
            <div className="ogabassey-cart-page__items">
              {podSplit.isSplitPodCart ? (
                <CartPagePodSplitView
                  displayCartTotal={displayCartTotal}
                  podSplit={podSplit}
                  renderCartLineItem={renderCartLineItem}
                />
              ) : (
                (() => {
                  const firstRealImageIndex = displayCart.findIndex((item) =>
                    Boolean(cleanUsableImage(item.image))
                  );
                  return displayCart.map((item, index) =>
                    renderCartLineItem(
                      item,
                      index,
                      index === firstRealImageIndex
                    )
                  );
                })()
              )}
              <CartInFeedAd />
            </div>

            <CartPageSummaryPanel
              displayCartTotal={displayCartTotal}
              hasNonNegotiableCartItem={hasNonNegotiableCartItem}
              hasPriceNegotiation={hasPriceNegotiation}
              isSplitPodCart={podSplit.isSplitPodCart}
              podGroupTotal={podSplit.podGroupTotal}
              prepaidGroupTotal={podSplit.prepaidGroupTotal}
              onCheckoutClick={handleCheckoutClick}
              onOpenTotalNegotiation={openTotalNegotiation}
            />
          </div>
        )}
      </div>

      {/* Negotiation Modal — only render when merchant context is available */}
      {negotiationState && merchant?.id && (
        <NegotiationModal
          isOpen={negotiationState.isOpen}
          onClose={() => setNegotiationState(null)}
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

      {/* Checkout Identity Gate */}
      <CheckoutIdentityModal
        isOpen={isIdentityModalOpen}
        onClose={() => setIsIdentityModalOpen(false)}
        checkoutUrl={podSplit.checkoutTargetUrl}
      />

      {displayCart.length > 0 && (
        <CartPageMobileCheckoutBar
          displayCartTotal={displayCartTotal}
          hasNonNegotiableCartItem={hasNonNegotiableCartItem}
          hasPriceNegotiation={hasPriceNegotiation}
          isSplitPodCart={podSplit.isSplitPodCart}
          onCheckoutClick={handleCheckoutClick}
          onOpenTotalNegotiation={openTotalNegotiation}
        />
      )}
      <CartPageNegotiationModeDialog
        hasNonNegotiableCartItem={hasNonNegotiableCartItem}
        isOpen={showNegotiateWarning}
        onCancel={() => {
          setShowNegotiateWarning(false);
          setPendingNegotiateItem(null);
        }}
        onOpenPendingItem={actuallyOpenItemNegotiation}
        onOpenTotalNegotiation={openTotalNegotiation}
        pendingItem={pendingNegotiateItem}
      />

      <AssuranceOptOutModal
        isOpen={Boolean(pendingOptOutItem)}
        itemName={pendingOptOutItem?.name ?? 'this device'}
        merchantId={merchant?.id}
        existingCartProductIds={cart.map((line) => line.id)}
        onKeepAssurance={() => setPendingOptOutItem(null)}
        onConfirmOptOut={() => {
          if (pendingOptOutItem) {
            toggleAssurance?.(pendingOptOutItem.cartItemId);
          }
          setPendingOptOutItem(null);
        }}
        onAddAccessory={(product) => cartState.addToCart?.(product, 1)}
      />
    </div>
  );
};
