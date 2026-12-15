import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { CartEmptyState } from '@/components/cart/CartEmptyState';
import CartLoadedView from '@/components/cart/CartLoadedView';
import CartStateView from '@/components/cart/CartStateView';
import { CartStatusOnlyScreen } from '@/components/cart/CartStatusOnlyScreen';
import { NativeCartAccountPanel } from '@/components/cart/NativeCartAccountPanel';
import PriceChangeModal from '@/components/cart/PriceChangeModal';
import { SharedCartStatusPanel } from '@/components/cart/SharedCartStatusPanel';
import { unavailableCartActions } from '@/components/cart/unavailable-cart-actions';
import { useCartGroupedCheckout } from '@/components/cart/use-cart-grouped-checkout';
import { useCartNegotiation } from '@/components/cart/use-cart-negotiation';
import { useCartPodSplit } from '@/components/cart/use-cart-pod-split';
import { useCartReprice } from '@/components/cart/use-cart-reprice';
import { useCartScreenItemHandlers } from '@/components/cart/use-cart-screen-item-handlers';
import { useCartStatusOnly } from '@/components/cart/use-cart-status-only';
import { warmCheckoutEntry } from '@/components/checkout/checkout-entry-prefetch';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useAuthStatus } from '@/hooks/use-auth-guard';
import { useCart } from '@/hooks/use-cart';
import { useHaptics } from '@/hooks/use-haptics';
import { useWarmMerchantPaymentSettings } from '@/hooks/use-warm-merchant-payment-settings';
import { isValidCartStore } from '@/lib/cart-validation';
import { CONFIG } from '@/lib/config';
import { getTemplateConfig } from '@/lib/templates';
import { formatPrice, useCartStore } from '@/stores/cart-store';
import { markSharedCartIntent } from '@/stores/shared-cart-writer';

export default function CartScreen({
  onStartShopping = () => router.dismissTo('/'),
}: {
  onStartShopping?: () => void;
}) {
  // Reconcile lines stamped pending while the setting was unknown: a
  // cold deep link to /cart never mounts the tab layout's warm-up.
  useWarmMerchantPaymentSettings();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const colorScheme = (useColorScheme() ?? 'light') as 'light' | 'dark';
  const colors = Colors[colorScheme];
  const { light: triggerHaptic, medium: triggerMediumHaptic } = useHaptics();
  const [isIdentityModalOpen, setIsIdentityModalOpen] = useState(false);
  const [isRetryingCartLoad, setIsRetryingCartLoad] = useState(false);

  const cartStore = useCartStore(
    useShallow((state) => ({
      items: state.items,
      itemCount: state.itemCount,
      subtotal: state.subtotal,
      addItem: state.addItem,
      updateQuantity: state.updateQuantity,
      removeItem: state.removeItem,
      clearCart: state.clearCart,
      toggleAssurance: state.toggleAssurance,
    }))
  );
  const cartStoreSnapshot: unknown = cartStore;
  const isCartStoreValid = isValidCartStore(cartStoreSnapshot);
  const hasCartLoadError = !isCartStoreValid;

  useEffect(() => {
    if (isCartStoreValid) {
      return;
    }

    const invalidCartStore =
      cartStoreSnapshot && typeof cartStoreSnapshot === 'object'
        ? (cartStoreSnapshot as Record<string, unknown>)
        : {};

    console.error('[CartScreen] Invalid cart store shape', {
      itemsType: typeof invalidCartStore.items,
      hasItemCount: typeof invalidCartStore.itemCount === 'function',
      hasSubtotal: typeof invalidCartStore.subtotal === 'function',
      hasUpdateQuantity: typeof invalidCartStore.updateQuantity === 'function',
      hasRemoveItem: typeof invalidCartStore.removeItem === 'function',
      hasClearCart: typeof invalidCartStore.clearCart === 'function',
      hasToggleAssurance:
        typeof invalidCartStore.toggleAssurance === 'function',
    });
  }, [isCartStoreValid, cartStoreSnapshot]);

  const items = hasCartLoadError ? [] : cartStore.items;
  const itemCount = hasCartLoadError ? 0 : cartStore.itemCount();
  const subtotal = hasCartLoadError ? 0 : cartStore.subtotal();
  const updateQuantity = hasCartLoadError
    ? unavailableCartActions.updateQuantity
    : cartStore.updateQuantity;
  const removeItem = hasCartLoadError
    ? unavailableCartActions.removeItem
    : cartStore.removeItem;
  const clearCart = hasCartLoadError
    ? unavailableCartActions.clearCart
    : cartStore.clearCart;
  const toggleAssurance = hasCartLoadError
    ? unavailableCartActions.toggleAssurance
    : cartStore.toggleAssurance;
  const { isAuthenticated } = useAuthStatus();
  const { addToCart } = useCart();
  const enableNegotiationModal =
    getTemplateConfig(CONFIG.BUSINESS_TYPE, CONFIG.TEMPLATE_ID).features
      ?.negotiationModal ?? true;

  const { handleQuantityChange, handleRemoveItem } = useCartScreenItemHandlers({
    updateQuantity,
    removeItem,
    triggerHaptic,
  });

  const {
    checkoutGroupTarget,
    isPreparing,
    handleCheckout,
    handleCheckoutGroup,
  } = useCartGroupedCheckout({
    isAuthenticated,
    triggerHaptic,
    onRequireIdentity: () => setIsIdentityModalOpen(true),
  });

  const podSplit = useCartPodSplit({
    items,
    addItem: hasCartLoadError ? undefined : cartStore.addItem,
    removeItem,
  });

  const handleReturnHome = () => {
    triggerHaptic();
    if (router.canGoBack()) {
      router.back();
      return;
    }

    router.replace('/');
  };

  const assuranceTotal = items.reduce((sum, item) => {
    if (!item.hasAssurance) return sum;
    const price = item.negotiatedPrice ?? item.price;
    return (
      sum + Math.round(price * item.quantity * (item.assuranceRate ?? 0.05))
    );
  }, 0);
  const grandTotal = subtotal + assuranceTotal;
  const {
    showNegotiateWarning,
    setShowNegotiateWarning,
    pendingNegotiateItem,
    setPendingNegotiateItem,
    hasNonNegotiableCartItem,
    actuallyOpenItemNegotiation,
    openItemNegotiation,
    openTotalNegotiation,
  } = useCartNegotiation({ items, grandTotal });

  // Reconcile cart prices against the live catalog when the cart opens.
  const {
    priceChanges,
    conditionChanges,
    unavailableLines,
    dismissPriceChanges,
  } = useCartReprice();
  const isPriceChangeVisible =
    priceChanges.length > 0 ||
    conditionChanges.length > 0 ||
    unavailableLines.length > 0;

  const handleRetryCartLoad = () => {
    setIsRetryingCartLoad(true);
    const rehydrateResult = useCartStore.persist.rehydrate();
    void Promise.resolve(rehydrateResult)
      .then(() => {
        router.replace('/cart');
      })
      .catch((error) => {
        console.error('[CartScreen] Failed to rehydrate cart store', error);
      })
      .finally(() => {
        setIsRetryingCartLoad(false);
      });
  };

  const statusOnly = useCartStatusOnly(items.length);
  if (hasCartLoadError) {
    return (
      <CartStateView
        variant="error"
        colorScheme={colorScheme}
        colors={colors}
        isRetrying={isRetryingCartLoad}
        onBack={handleReturnHome}
        onRetry={handleRetryCartLoad}
        onStartShopping={onStartShopping}
      />
    );
  }

  if (statusOnly) return <CartStatusOnlyScreen />;

  if (items.length === 0) {
    return (
      <CartEmptyState
        colorScheme={colorScheme}
        colors={colors}
        onBack={handleReturnHome}
        onRetry={handleRetryCartLoad}
        onStartShopping={onStartShopping}
      />
    );
  }

  return (
    <>
      <SharedCartStatusPanel />
      <NativeCartAccountPanel />
      <CartLoadedView
        addToCart={addToCart}
        checkoutGroupTarget={checkoutGroupTarget}
        colorScheme={colorScheme}
        colors={colors}
        enableNegotiationModal={enableNegotiationModal}
        formatPrice={formatPrice}
        grandTotal={grandTotal}
        isPreparingCheckout={isPreparing}
        handleCheckout={handleCheckout}
        handleCheckoutGroup={handleCheckoutGroup}
        handleClearCart={() => {
          // Intent-to-open fencing: a confirmed clear must never land
          // under an in-flight checkout, even at the cost of one
          // spurious Cart changed alert when the dialog is cancelled.
          markSharedCartIntent();
          Alert.alert('Clear Cart', 'Remove all items from your cart?', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Clear', style: 'destructive', onPress: clearCart },
          ]);
        }}
        handleReturnHome={handleReturnHome}
        handleQuantityChange={handleQuantityChange}
        handleRemoveItem={handleRemoveItem}
        hasNonNegotiableCartItem={hasNonNegotiableCartItem}
        insetsTop={insets.top}
        isIdentityModalOpen={isIdentityModalOpen}
        itemCount={itemCount}
        items={items}
        onBulkNegotiate={openTotalNegotiation}
        onCloseIdentityModal={() => setIsIdentityModalOpen(false)}
        onCloseNegotiateWarning={() => {
          setShowNegotiateWarning(false);
          setPendingNegotiateItem(null);
        }}
        onCheckoutPressIn={() => {
          router.prefetch('/checkout');
          warmCheckoutEntry(queryClient);
        }}
        onNegotiateItem={actuallyOpenItemNegotiation}
        onNegotiateTotal={() => {
          triggerHaptic();
          openTotalNegotiation();
        }}
        onOpenItemNegotiation={(item) => {
          triggerHaptic();
          openItemNegotiation(item);
        }}
        pendingNegotiateItem={pendingNegotiateItem}
        podSplit={podSplit}
        removeClippedSubviews={Platform.OS === 'android'}
        showNegotiateWarning={showNegotiateWarning}
        toggleAssurance={(itemId) => {
          triggerHaptic();
          toggleAssurance(itemId);
        }}
        triggerHaptic={triggerHaptic}
        triggerMediumHaptic={triggerMediumHaptic}
        updateQuantity={updateQuantity}
      />
      <PriceChangeModal
        visible={isPriceChangeVisible}
        changes={priceChanges}
        conditionChanges={conditionChanges}
        unavailableLines={unavailableLines}
        onClose={dismissPriceChanges}
        colors={colors}
      />
    </>
  );
}
