import Ionicons from '@react-native-vector-icons/ionicons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useReduceMotion } from '@/components/wallet/use-reduce-motion';
import { palette, RADIUS, SPACING } from '@/constants/Colors';
import type { ThemeColors } from '@/hooks/useTheme';

interface CartPodSplitDividerProps {
  combinedTotal: number;
  onlineItemCount: number;
  formatPrice: (amount: number) => string;
  colors: ThemeColors;
  isDark: boolean;
  onPrepayAll: () => void;
  onRemoveOnlineItems: () => void;
  triggerLightHaptic?: () => void;
  triggerMediumHaptic?: () => void;
}

function pressTimingConfig(duration: number) {
  return {
    duration,
    ...(Easing?.bezier ? { easing: Easing.bezier(0.23, 1, 0.32, 1) } : {}),
  };
}

export function CartPodSplitDivider({
  combinedTotal,
  onlineItemCount,
  formatPrice,
  colors,
  isDark,
  onPrepayAll,
  onRemoveOnlineItems,
  triggerLightHaptic,
  triggerMediumHaptic,
}: CartPodSplitDividerProps) {
  const reducedMotion = useReduceMotion() === true;
  const prepayScale = useSharedValue(1);
  const removeScale = useSharedValue(1);

  const prepayAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: prepayScale.value }],
  }));
  const removeAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: removeScale.value }],
  }));

  const containerBg = isDark ? 'rgba(245, 158, 11, 0.12)' : '#FFFBEB';
  const containerBorder = isDark ? 'rgba(251, 191, 36, 0.32)' : '#FDE68A';
  const badgeBg = isDark ? 'rgba(245, 158, 11, 0.22)' : '#FEF3C7';
  const accentText = isDark ? '#FDE68A' : '#78350F';
  const subtleText = isDark ? '#FCD34D' : '#92400E';

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: containerBg, borderColor: containerBorder },
      ]}
    >
      <View style={styles.pillRow}>
        <View style={[styles.hairline, { backgroundColor: containerBorder }]} />
        <View style={[styles.pill, { backgroundColor: badgeBg }]}>
          <Ionicons
            name="information-circle-outline"
            size={13}
            color={accentText}
          />
          <Text style={[styles.pillText, { color: accentText }]}>
            Separate checkouts apply 2 delivery fees
          </Text>
        </View>
        <View style={[styles.hairline, { backgroundColor: containerBorder }]} />
      </View>

      <Text style={[styles.description, { color: subtleText }]}>
        Want 1 delivery fee? Prepay for all items together, or remove{' '}
        {onlineItemCount === 1
          ? 'the online-only item'
          : `${onlineItemCount} online-only items`}{' '}
        to stick with Pay on Delivery.
      </Text>

      <View style={styles.actions}>
        <Animated.View style={prepayAnimatedStyle}>
          <Pressable
            onPressIn={() => {
              if (!reducedMotion) {
                prepayScale.value = withTiming(0.97, pressTimingConfig(130));
              }
            }}
            onPressOut={() => {
              if (!reducedMotion) {
                prepayScale.value = withTiming(1, pressTimingConfig(150));
              }
            }}
            onPress={() => {
              triggerLightHaptic?.();
              onPrepayAll();
            }}
            accessibilityRole="button"
            accessibilityLabel={`Prepay for all ${formatPrice(combinedTotal)} with 1 delivery fee`}
            style={[
              styles.primaryAction,
              { backgroundColor: isDark ? colors.primary : '#111827' },
            ]}
          >
            <Ionicons name="layers-outline" size={15} color="#FFFFFF" />
            <Text style={styles.primaryActionText}>
              Prepay for all • {formatPrice(combinedTotal)} (1 fee)
            </Text>
          </Pressable>
        </Animated.View>

        <Animated.View style={removeAnimatedStyle}>
          <Pressable
            onPressIn={() => {
              if (!reducedMotion) {
                removeScale.value = withTiming(0.97, pressTimingConfig(130));
              }
            }}
            onPressOut={() => {
              if (!reducedMotion) {
                removeScale.value = withTiming(1, pressTimingConfig(150));
              }
            }}
            onPress={() => {
              triggerMediumHaptic?.();
              onRemoveOnlineItems();
            }}
            accessibilityRole="button"
            accessibilityLabel={`Remove online-only ${onlineItemCount === 1 ? 'item' : 'items'}`}
            style={[
              styles.secondaryAction,
              {
                backgroundColor: isDark ? colors.card : '#FFFFFF',
                borderColor: containerBorder,
              },
            ]}
          >
            <Ionicons name="trash-outline" size={14} color={accentText} />
            <Text style={[styles.secondaryActionText, { color: accentText }]}>
              Remove online-only {onlineItemCount === 1 ? 'item' : 'items'}
            </Text>
          </Pressable>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 4,
    marginVertical: SPACING.xs,
    gap: SPACING.sm,
  },
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  hairline: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: RADIUS.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pillText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  description: {
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
  },
  actions: {
    gap: 8,
  },
  primaryAction: {
    minHeight: 44,
    borderRadius: RADIUS.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
    gap: 6,
  },
  primaryActionText: {
    color: palette.white,
    fontSize: 12,
    fontWeight: '700',
  },
  secondaryAction: {
    minHeight: 44,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
    gap: 6,
  },
  secondaryActionText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
