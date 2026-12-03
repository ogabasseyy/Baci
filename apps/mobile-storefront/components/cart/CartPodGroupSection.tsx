import {
  type PayOnDeliveryGroupSummary,
  payOnDeliveryReasonCopy,
} from '@baci/shared/contracts';
import Ionicons from '@react-native-vector-icons/ionicons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  LinearTransition,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useReduceMotion } from '@/components/wallet/use-reduce-motion';
import { palette, RADIUS, SPACING } from '@/constants/Colors';
import type { ThemeColors } from '@/hooks/useTheme';

interface CartPodGroupSectionProps {
  variant: 'pod' | 'prepaid';
  itemCount: number;
  groupSubtotal: number;
  formatPrice: (amount: number) => string;
  colors: ThemeColors;
  isDark: boolean;
  podGroupSummary?: PayOnDeliveryGroupSummary | null;
  onCheckoutGroup: () => void;
  triggerHaptic?: () => void;
  children: ReactNode;
}

function pressTimingConfig(duration: number) {
  return {
    duration,
    ...(Easing?.bezier ? { easing: Easing.bezier(0.23, 1, 0.32, 1) } : {}),
  };
}

export function CartPodGroupSection({
  variant,
  itemCount,
  groupSubtotal,
  formatPrice,
  colors,
  isDark,
  podGroupSummary,
  onCheckoutGroup,
  triggerHaptic,
  children,
}: CartPodGroupSectionProps) {
  const isPod = variant === 'pod';
  const reducedMotion = useReduceMotion() === true;
  const scale = useSharedValue(1);

  const animatedButtonStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const subtotalWarning =
    isPod &&
    podGroupSummary &&
    !podGroupSummary.eligible &&
    podGroupSummary.reasonCode
      ? payOnDeliveryReasonCopy[podGroupSummary.reasonCode]
      : null;

  const headerBg = isPod
    ? isDark
      ? 'rgba(5, 150, 105, 0.16)'
      : '#ECFDF5'
    : isDark
      ? colors.muted
      : palette.gray[50];
  const badgeBg = isPod ? '#047857' : isDark ? colors.primary : '#111827';
  const ctaBg = isPod ? '#047857' : isDark ? colors.primary : '#111827';
  const ctaText = '#FFFFFF';

  const handlePressIn = () => {
    if (!reducedMotion) {
      scale.value = withTiming(0.97, pressTimingConfig(130));
    }
  };

  const handlePressOut = () => {
    if (!reducedMotion) {
      scale.value = withTiming(1, pressTimingConfig(150));
    }
  };

  const handlePress = () => {
    triggerHaptic?.();
    onCheckoutGroup();
  };

  return (
    <Animated.View
      layout={
        reducedMotion || !LinearTransition?.springify
          ? undefined
          : LinearTransition.springify().damping(24).stiffness(260)
      }
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <View
        style={[
          styles.header,
          { backgroundColor: headerBg, borderBottomColor: colors.border },
        ]}
      >
        <View style={styles.headerLeft}>
          <View style={[styles.iconBox, { backgroundColor: badgeBg }]}>
            <Ionicons
              name={isPod ? 'car-outline' : 'card-outline'}
              size={16}
              color="#FFFFFF"
            />
          </View>
          <View style={styles.headerCopy}>
            <Text
              style={[styles.title, { color: colors.text }]}
              numberOfLines={1}
            >
              {isPod ? 'Pay on Delivery Eligible' : 'Online Payment Only'}
            </Text>
            <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
              {itemCount} {itemCount === 1 ? 'item' : 'items'} •{' '}
              {isPod ? 'Pay cash/POS at delivery' : 'Card, Transfer or BNPL'}
            </Text>
          </View>
        </View>
        <Text style={[styles.subtotal, { color: colors.text }]}>
          {formatPrice(groupSubtotal)}
        </Text>
      </View>

      <View style={styles.body}>{children}</View>

      <View style={[styles.footer, { borderTopColor: colors.border }]}>
        {subtotalWarning ? (
          <View
            style={[
              styles.warningBox,
              {
                backgroundColor: isDark
                  ? 'rgba(245, 158, 11, 0.14)'
                  : palette.amber[100],
              },
            ]}
          >
            <Ionicons
              name="alert-circle-outline"
              size={15}
              color={isDark ? '#FBBF24' : palette.amber[800]}
            />
            <Text
              style={[
                styles.warningText,
                { color: isDark ? '#FDE68A' : palette.amber[800] },
              ]}
            >
              {subtotalWarning}
            </Text>
          </View>
        ) : null}

        <Animated.View style={animatedButtonStyle}>
          <Pressable
            onPressIn={handlePressIn}
            onPressOut={handlePressOut}
            onPress={handlePress}
            accessibilityRole="button"
            accessibilityLabel={
              isPod
                ? `Checkout Pay on Delivery items, ${formatPrice(groupSubtotal)}`
                : `Checkout Online items, ${formatPrice(groupSubtotal)}`
            }
            style={[styles.ctaButton, { backgroundColor: ctaBg }]}
          >
            <Text style={[styles.ctaLabel, { color: ctaText }]}>
              {isPod
                ? 'Checkout Pay on Delivery items'
                : 'Checkout Online items'}
            </Text>
            <Text style={[styles.ctaDot, { color: ctaText }]}>•</Text>
            <Text style={[styles.ctaLabel, { color: ctaText }]}>
              {formatPrice(groupSubtotal)}
            </Text>
            <Ionicons name="arrow-forward" size={16} color={ctaText} />
          </Pressable>
        </Animated.View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
    borderBottomWidth: 1,
    gap: SPACING.sm,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    flex: 1,
  },
  iconBox: {
    width: 30,
    height: 30,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: {
    flex: 1,
  },
  title: {
    fontSize: 14,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 12,
    marginTop: 1,
  },
  subtotal: {
    fontSize: 14,
    fontWeight: '700',
  },
  body: {
    padding: SPACING.sm,
    gap: SPACING.sm,
  },
  footer: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
    borderTopWidth: 1,
    gap: SPACING.sm,
  },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  warningText: {
    fontSize: 12,
    flex: 1,
    lineHeight: 16,
  },
  ctaButton: {
    minHeight: 46,
    borderRadius: RADIUS.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
    gap: 6,
  },
  ctaLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  ctaDot: {
    fontSize: 13,
    opacity: 0.6,
  },
});
