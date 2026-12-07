import type { OrderDetailOutput } from '@baci/shared/contracts';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { RADIUS, SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

interface OrderSummaryCardProps {
  data: OrderDetailOutput;
  onQuickPrompt: (prompt: string) => void;
  onDismissSheet: () => void;
}

export function OrderSummaryCard({
  data,
  onQuickPrompt,
  onDismissSheet,
}: OrderSummaryCardProps) {
  const { colors } = useTheme();
  const balance = Math.max(0, data.total - data.amountPaid);

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.text }]}>
          Order #{data.orderNumber}
        </Text>
        <Text
          style={[
            styles.badge,
            {
              color: data.isCancelled ? colors.error : colors.primary,
            },
          ]}
        >
          {data.shippingStatus} · {data.paymentStatus}
        </Text>
      </View>

      <Text style={[styles.customer, { color: colors.textSecondary }]}>
        {data.customerName}
        {data.customerPhone ? ` · ${data.customerPhone}` : ''}
      </Text>

      <View style={[styles.itemsBox, { borderTopColor: colors.border }]}>
        {data.items.slice(0, 6).map((item) => (
          <View key={item.id} style={styles.itemRow}>
            <Text style={[styles.itemName, { color: colors.text }]}>
              {item.quantity}x {item.name}
              {item.variantName ? ` (${item.variantName})` : ''}
            </Text>
            <Text style={[styles.itemPrice, { color: colors.textSecondary }]}>
              {data.currency}{' '}
              {Math.round(item.price * item.quantity).toLocaleString()}
            </Text>
          </View>
        ))}
      </View>

      <View style={[styles.totalsRow, { borderTopColor: colors.border }]}>
        <Text style={[styles.totalText, { color: colors.text }]}>
          Total: {data.currency} {Math.round(data.total).toLocaleString()}
        </Text>
        {balance > 0 && (
          <Text style={[styles.balanceText, { color: colors.warning }]}>
            Due: {data.currency} {Math.round(balance).toLocaleString()}
          </Text>
        )}
      </View>

      <View style={styles.actions}>
        {data.canSendReminder && (
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              onQuickPrompt(
                `Propose sending a payment reminder for order ${data.id} (#${data.orderNumber})`
              )
            }
            style={[styles.btn, { backgroundColor: colors.primaryLight }]}
          >
            <Text style={[styles.btnText, { color: colors.primary }]}>
              Send Reminder
            </Text>
          </Pressable>
        )}
        {data.canSelfFulfill && (
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              onQuickPrompt(
                `Propose self-fulfilling order ${data.id} (#${data.orderNumber})`
              )
            }
            style={[styles.btn, { backgroundColor: colors.warningLight }]}
          >
            <Text style={[styles.btnText, { color: colors.warning }]}>
              Self-Fulfill
            </Text>
          </Pressable>
        )}
        {data.canUpdateStatus && data.shippingStatus === 'pending' && (
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              onQuickPrompt(
                `Propose marking order ${data.id} (#${data.orderNumber}) as processing`
              )
            }
            style={[styles.btn, { backgroundColor: colors.successLight }]}
          >
            <Text style={[styles.btnText, { color: colors.success }]}>
              Mark Processing
            </Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            onDismissSheet();
            router.push(`/(admin)/order/${data.id}` as never);
          }}
          style={[styles.btn, { backgroundColor: colors.inputBg }]}
        >
          <Text style={[styles.btnText, { color: colors.text }]}>
            Open Order
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    gap: SPACING.xs,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  title: { fontSize: 15, fontWeight: '700' },
  badge: { fontSize: 11, fontWeight: '700', textTransform: 'capitalize' },
  customer: { fontSize: 12 },
  itemsBox: { borderTopWidth: 1, paddingTop: SPACING.xs, gap: 4 },
  itemRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  itemName: { fontSize: 12, flex: 1 },
  itemPrice: { fontSize: 12, fontWeight: '600' },
  totalsRow: {
    borderTopWidth: 1,
    paddingTop: SPACING.xs,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  totalText: { fontSize: 13, fontWeight: '700' },
  balanceText: { fontSize: 13, fontWeight: '700' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.xs },
  btn: {
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
  },
  btnText: { fontSize: 12, fontWeight: '600' },
});
