import Ionicons from '@react-native-vector-icons/ionicons';
import { useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { CheckoutIdentityModal } from '@/components/checkout/checkout-identity';
import { PatternedBackground } from '@/components/storefront/PatternedBackground';
import { palette, SPACING } from '@/constants/Colors';
import type { AddToCartInput } from '@/hooks/cart-stock';
import type { ThemeColors } from '@/hooks/useTheme';
import type { CartItem } from '@/stores/cart-store';
import AssuranceOptOutModal from './AssuranceOptOutModal';
import { toAccessoryCartItem } from './assurance-opt-out-helpers';
import CartCheckoutFooter from './CartCheckoutFooter';
import CartItemCard from './CartItemCard';
import { CartPodSplitView, CartRemovedOnlineNotice } from './CartPodSplitView';
import NegotiationWarningModal from './NegotiationWarningModal';
import styles from './styles';
import type { CartPodSplitState } from './use-cart-pod-split';

interface CartLoadedViewProps {
  addToCart: (item: AddToCartInput) => void;
  checkoutGroupTarget?: 'pod' | 'prepaid' | 'all';
  colorScheme: 'light' | 'dark';
  colors: ThemeColors;
  enableNegotiationModal: boolean;
  formatPrice: (amount: number) => string;
  grandTotal: number;
  isPreparingCheckout?: boolean;
  handleCheckout: () => void;
  handleCheckoutGroup?: (group: 'pod' | 'prepaid' | 'all') => void;
  handleClearCart: () => void;
  handleReturnHome: () => void;
  handleQuantityChange: (item: CartItem, delta: number) => void;
  handleRemoveItem: (item: CartItem) => void;
  hasNonNegotiableCartItem: boolean;
  insetsTop: number;
  isIdentityModalOpen: boolean;
  itemCount: number;
  items: CartItem[];
  onCloseIdentityModal: () => void;
  onCloseNegotiateWarning: () => void;
  onCheckoutPressIn: () => void;
  onBulkNegotiate: () => void;
  onNegotiateItem: (item: CartItem) => void;
  onNegotiateTotal: () => void;
  onOpenItemNegotiation: (item: CartItem) => void;
  pendingNegotiateItem: CartItem | null;
  podSplit?: CartPodSplitState;
  removeClippedSubviews: boolean;
  showNegotiateWarning: boolean;
  toggleAssurance: (itemId: string) => void;
  triggerHaptic: () => void;
  triggerMediumHaptic?: () => void;
  updateQuantity: (itemId: string, quantity: number) => void;
}

const CART_ITEM_FULL_HEIGHT = 250 + SPACING.md;

function getItemLayout(
  _data: ArrayLike<CartItem> | null | undefined,
  index: number
) {
  return {
    length: CART_ITEM_FULL_HEIGHT,
    offset: CART_ITEM_FULL_HEIGHT * index,
    index,
  };
}

export default function CartLoadedView({
  addToCart,
  checkoutGroupTarget = 'all',
  colorScheme,
  colors,
  enableNegotiationModal,
  formatPrice,
  grandTotal,
  isPreparingCheckout,
  handleCheckout,
  handleCheckoutGroup,
  handleClearCart,
  handleReturnHome,
  handleQuantityChange,
  handleRemoveItem,
  hasNonNegotiableCartItem,
  insetsTop,
  isIdentityModalOpen,
  itemCount,
  items,
  onCloseIdentityModal,
  onCloseNegotiateWarning,
  onCheckoutPressIn,
  onBulkNegotiate,
  onNegotiateItem,
  onNegotiateTotal,
  onOpenItemNegotiation,
  pendingNegotiateItem,
  podSplit,
  removeClippedSubviews,
  showNegotiateWarning,
  toggleAssurance,
  triggerHaptic,
  triggerMediumHaptic,
  updateQuantity,
}: CartLoadedViewProps) {
  const isDark = colorScheme === 'dark';
  const surfaceInset = isDark ? colors.muted : colors.background;
  const disabledIconColor = isDark ? colors.textSecondary : palette.gray[300];
  const negotiateSurface = isDark
    ? 'rgba(220, 38, 38, 0.12)'
    : colors.background;
  const negotiateBorder = isDark
    ? 'rgba(248, 113, 113, 0.35)'
    : palette.red[100];
  const checkoutDotColor = isDark
    ? 'rgba(0, 0, 0, 0.28)'
    : 'rgba(255,255,255,0.4)';
  const hasAcceptedNegotiation = items.some(
    (item) => item.negotiationStatus === 'accepted'
  );
  const [pendingOptOutItem, setPendingOptOutItem] = useState<CartItem | null>(
    null
  );
  const handleToggleAssurance = (itemId: string) => {
    const target = items.find((entry) => entry.id === itemId);
    if (target?.hasAssurance) {
      setPendingOptOutItem(target);
      return;
    }
    toggleAssurance(itemId);
  };

  const renderCartItemCard = (item: CartItem) => (
    <CartItemCard
      key={item.id}
      item={item}
      handleQuantityChange={handleQuantityChange}
      handleRemoveItem={handleRemoveItem}
      toggleAssurance={handleToggleAssurance}
      openItemNegotiation={
        enableNegotiationModal ? onOpenItemNegotiation : undefined
      }
      updateQuantity={updateQuantity}
      formatPrice={formatPrice}
      colors={colors}
      surfaceInset={surfaceInset}
      disabledIconColor={disabledIconColor}
      negotiateSurface={negotiateSurface}
      negotiateBorder={negotiateBorder}
    />
  );

  const isSplitPodCart = podSplit?.isSplitPodCart === true;
  const secureBadge = (
    <View style={styles.secureBadgeInside}>
      <Ionicons
        name="shield-checkmark-outline"
        size={14}
        color={colors.textSecondary}
      />
      <Text style={[styles.secureBadgeText, { color: colors.textSecondary }]}>
        Secure Checkout
      </Text>
    </View>
  );

  return (
    <View style={styles.container}>
      <PatternedBackground
        backgroundColor={colors.background}
        isDark={isDark}
      />

      <View
        style={[
          styles.header,
          {
            backgroundColor: colors.background,
            borderBottomColor: colors.border,
            paddingTop: insetsTop + SPACING.sm,
          },
        ]}
      >
        <View style={styles.headerLeft}>
          <Pressable
            onPress={handleReturnHome}
            hitSlop={12}
            style={[
              styles.backButton,
              { backgroundColor: surfaceInset, borderColor: colors.border },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Back to home"
          >
            <Ionicons name="arrow-back" size={18} color={colors.text} />
          </Pressable>
          <Ionicons name="cart" size={24} color={colors.primary} />
          <Text style={[styles.headerTitle, { color: colors.text }]}>Cart</Text>
          <Text style={[styles.headerCount, { color: colors.textSecondary }]}>
            ({itemCount})
          </Text>
        </View>
        <Pressable
          onPress={handleClearCart}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Clear cart"
        >
          <Text style={[styles.clearText, { color: colors.primary }]}>
            Clear All
          </Text>
        </Pressable>
      </View>

      {podSplit ? (
        <CartRemovedOnlineNotice
          count={podSplit.removedOnlineItemsCount}
          colors={colors}
          onUndo={podSplit.undoRemoveOnlineItems}
        />
      ) : null}

      {isSplitPodCart && podSplit ? (
        <CartPodSplitView
          colors={colors}
          formatPrice={formatPrice}
          grandTotal={grandTotal}
          handleCheckout={handleCheckout}
          handleCheckoutGroup={handleCheckoutGroup}
          isDark={isDark}
          podSplit={podSplit}
          renderCartItemCard={renderCartItemCard}
          secureBadge={secureBadge}
          triggerHaptic={triggerHaptic}
          triggerMediumHaptic={triggerMediumHaptic}
        />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          getItemLayout={getItemLayout}
          removeClippedSubviews={removeClippedSubviews}
          maxToRenderPerBatch={10}
          windowSize={5}
          initialNumToRender={5}
          style={styles.scrollView}
          contentContainerStyle={[styles.scrollContent, { paddingBottom: 180 }]}
          showsVerticalScrollIndicator={false}
          renderItem={({ item }) => renderCartItemCard(item)}
          ListFooterComponent={secureBadge}
        />
      )}

      <CartCheckoutFooter
        checkoutDotColor={checkoutDotColor}
        colors={colors}
        enableNegotiationModal={enableNegotiationModal}
        formatPrice={formatPrice}
        grandTotal={grandTotal}
        hasAcceptedNegotiation={hasAcceptedNegotiation}
        hasNonNegotiableItem={hasNonNegotiableCartItem}
        isPreparingCheckout={isPreparingCheckout}
        isSplitPodCart={isSplitPodCart}
        onCheckout={handleCheckout}
        onCheckoutPressIn={onCheckoutPressIn}
        onNegotiateTotal={onNegotiateTotal}
        surfaceInset={surfaceInset}
      />

      <CheckoutIdentityModal
        isOpen={isIdentityModalOpen}
        onClose={onCloseIdentityModal}
        checkoutGroup={checkoutGroupTarget}
      />
      <NegotiationWarningModal
        visible={showNegotiateWarning}
        pendingItem={pendingNegotiateItem}
        hasNonNegotiableCartItem={hasNonNegotiableCartItem}
        onClose={onCloseNegotiateWarning}
        onNegotiateItem={onNegotiateItem}
        onBulkNegotiate={onBulkNegotiate}
        triggerHaptic={triggerHaptic}
        colors={colors}
      />
      <AssuranceOptOutModal
        visible={Boolean(pendingOptOutItem)}
        itemName={pendingOptOutItem?.name ?? 'this device'}
        existingCartProductIds={items.map((entry) => entry.product_id)}
        formatPrice={formatPrice}
        onKeepAssurance={() => setPendingOptOutItem(null)}
        onConfirmOptOut={() => {
          if (pendingOptOutItem) toggleAssurance(pendingOptOutItem.id);
          setPendingOptOutItem(null);
        }}
        onAddAccessory={(product) => addToCart(toAccessoryCartItem(product))}
        colors={colors}
      />
    </View>
  );
}
