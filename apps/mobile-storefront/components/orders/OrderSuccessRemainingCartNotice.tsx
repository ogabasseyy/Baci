import Ionicons from '@react-native-vector-icons/ionicons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type Colors from '@/constants/Colors';
import { useCartStore } from '@/stores/cart-store';

export function OrderSuccessRemainingCartNotice({
  colors,
  remainingCartCount,
  onCheckoutRemaining,
}: {
  colors: typeof Colors.light;
  remainingCartCount: number;
  onCheckoutRemaining: () => void;
}) {
  if (remainingCartCount <= 0) return null;

  return (
    <View
      style={[
        styles.container,
        {
          borderColor: colors.border,
          backgroundColor: colors.card,
        },
      ]}
    >
      <Text style={[styles.title, { color: colors.text }]}>
        You still have {remainingCartCount}{' '}
        {remainingCartCount === 1 ? 'item' : 'items'} waiting in your cart
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Checkout remaining items"
        onPress={onCheckoutRemaining}
        style={[styles.button, { backgroundColor: colors.primary }]}
      >
        <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>
          Checkout remaining items
        </Text>
        <Ionicons
          name="arrow-forward"
          size={16}
          color={colors.primaryForeground}
        />
      </Pressable>
    </View>
  );
}

/** Subscribes to remaining cart items so OrderSuccessScreen stays slim. */
export function OrderSuccessRemainingCartSlot({
  colors,
  remainingCartCount,
  onCheckoutRemaining,
}: {
  colors: typeof Colors.light;
  remainingCartCount?: number;
  onCheckoutRemaining?: () => void;
}) {
  const storeCount = useCartStore((state) => state.items.length);
  const resolvedCount = remainingCartCount ?? storeCount;
  const resolvedHandler =
    onCheckoutRemaining ?? (() => router.replace('/checkout'));

  return (
    <OrderSuccessRemainingCartNotice
      colors={colors}
      remainingCartCount={resolvedCount}
      onCheckoutRemaining={resolvedHandler}
    />
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    marginTop: 12,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  title: {
    fontSize: 14,
    fontWeight: '700',
  },
  button: {
    minHeight: 44,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  buttonText: {
    fontSize: 13,
    fontWeight: '700',
  },
});
