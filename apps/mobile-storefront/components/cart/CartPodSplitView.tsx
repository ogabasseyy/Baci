import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { RADIUS, SPACING } from '@/constants/Colors';
import type { ThemeColors } from '@/hooks/useTheme';
import type { CartItem } from '@/stores/cart-store';
import { CartPodGroupSection } from './CartPodGroupSection';
import { CartPodSplitDivider } from './CartPodSplitDivider';
import styles from './styles';
import type { CartPodSplitState } from './use-cart-pod-split';

export function CartRemovedOnlineNotice({
  count,
  colors,
  onUndo,
}: {
  count: number;
  colors: ThemeColors;
  onUndo: () => void;
}) {
  if (count <= 0) return null;
  return (
    <View
      style={[
        noticeStyles.banner,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
        },
      ]}
    >
      <Text style={[noticeStyles.text, { color: colors.text }]}>
        Removed {count} {count === 1 ? 'online-only item' : 'online-only items'}
        . Ready for Pay on Delivery.
      </Text>
      <Pressable
        onPress={onUndo}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel="Undo removing online-only items"
        style={[noticeStyles.undoButton, { backgroundColor: colors.primary }]}
      >
        <Text
          style={[noticeStyles.undoLabel, { color: colors.primaryForeground }]}
        >
          Undo
        </Text>
      </Pressable>
    </View>
  );
}

export function CartPodSplitView({
  colors,
  formatPrice,
  grandTotal,
  handleCheckout,
  handleCheckoutGroup,
  isDark,
  podSplit,
  renderCartItemCard,
  secureBadge,
  triggerHaptic,
  triggerMediumHaptic,
}: {
  colors: ThemeColors;
  formatPrice: (amount: number) => string;
  grandTotal: number;
  handleCheckout: () => void;
  handleCheckoutGroup?: (group: 'pod' | 'prepaid' | 'all') => void;
  isDark: boolean;
  podSplit: CartPodSplitState;
  renderCartItemCard: (item: CartItem) => ReactNode;
  secureBadge: ReactNode;
  triggerHaptic: () => void;
  triggerMediumHaptic?: () => void;
}) {
  return (
    <ScrollView
      style={styles.scrollView}
      contentContainerStyle={[
        styles.scrollContent,
        { paddingBottom: 196, gap: SPACING.sm },
      ]}
      showsVerticalScrollIndicator={false}
    >
      <CartPodGroupSection
        variant="pod"
        itemCount={podSplit.podItems.length}
        groupSubtotal={podSplit.podGroupTotal}
        formatPrice={formatPrice}
        colors={colors}
        isDark={isDark}
        podGroupSummary={podSplit.podGroupSummary}
        onCheckoutGroup={() =>
          handleCheckoutGroup ? handleCheckoutGroup('pod') : handleCheckout()
        }
        triggerHaptic={triggerHaptic}
      >
        {podSplit.podItems.map(renderCartItemCard)}
      </CartPodGroupSection>

      <CartPodSplitDivider
        combinedTotal={grandTotal}
        onlineItemCount={podSplit.prepaidItems.length}
        formatPrice={formatPrice}
        colors={colors}
        isDark={isDark}
        onPrepayAll={() =>
          handleCheckoutGroup ? handleCheckoutGroup('all') : handleCheckout()
        }
        onRemoveOnlineItems={podSplit.removeOnlineItems}
        triggerLightHaptic={triggerHaptic}
        triggerMediumHaptic={triggerMediumHaptic}
      />

      <CartPodGroupSection
        variant="prepaid"
        itemCount={podSplit.prepaidItems.length}
        groupSubtotal={podSplit.prepaidGroupTotal}
        formatPrice={formatPrice}
        colors={colors}
        isDark={isDark}
        onCheckoutGroup={() =>
          handleCheckoutGroup
            ? handleCheckoutGroup('prepaid')
            : handleCheckout()
        }
        triggerHaptic={triggerHaptic}
      >
        {podSplit.prepaidItems.map(renderCartItemCard)}
      </CartPodGroupSection>

      {secureBadge}
    </ScrollView>
  );
}

const noticeStyles = StyleSheet.create({
  banner: {
    marginHorizontal: SPACING.md,
    marginTop: SPACING.sm,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  text: {
    fontSize: 12,
    flex: 1,
  },
  undoButton: {
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  undoLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
});
