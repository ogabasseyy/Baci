import type { OrderListOutput } from '@baci/shared/contracts';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { RADIUS, SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

interface OrderListCardProps {
  data: OrderListOutput;
  onQuickPrompt: (prompt: string) => void;
  onDismissSheet: () => void;
}

export function OrderListCard({
  data,
  onQuickPrompt,
  onDismissSheet,
}: OrderListCardProps) {
  const { colors } = useTheme();
  const scopeLabel =
    data.scope === 'branch' && data.branchName
      ? data.branchName
      : data.scope === 'branch'
        ? 'Branch'
        : 'Store-wide';

  const getPaymentTone = (status: string) => {
    if (status === 'paid') {
      return { bg: colors.successLight, fg: colors.success };
    }
    if (status === 'failed' || status === 'refunded') {
      return { bg: colors.errorLight, fg: colors.error };
    }
    return { bg: colors.warningLight, fg: colors.warning };
  };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.text }]}>
          Orders ({data.items.length} of {data.totalMatched})
        </Text>
        <View
          style={[styles.scopeBadge, { backgroundColor: colors.primaryLight }]}
        >
          <Text style={[styles.scope, { color: colors.primary }]}>
            {scopeLabel}
          </Text>
        </View>
      </View>

      {data.items.length === 0 ? (
        <Text style={[styles.empty, { color: colors.textSecondary }]}>
          No matching orders found.
        </Text>
      ) : (
        data.items.slice(0, 8).map((order) => {
          const payTone = getPaymentTone(order.paymentStatus);
          const canRemind = !['paid', 'refunded'].includes(order.paymentStatus);
          return (
            <View
              key={order.id}
              style={[
                styles.orderTile,
                { backgroundColor: colors.inputBg, borderColor: colors.border },
              ]}
            >
              <View style={styles.topRow}>
                <View style={styles.orderLead}>
                  <Text
                    numberOfLines={1}
                    style={[styles.orderNum, { color: colors.text }]}
                  >
                    #{order.orderNumber}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[styles.customer, { color: colors.textSecondary }]}
                  >
                    {order.customerName} · {order.itemCount}{' '}
                    {order.itemCount === 1 ? 'item' : 'items'}
                  </Text>
                </View>
                <Text style={[styles.amount, { color: colors.text }]}>
                  {order.currency} {Math.round(order.total).toLocaleString()}
                </Text>
              </View>

              <View style={styles.badgesRow}>
                <View style={[styles.pill, { backgroundColor: payTone.bg }]}>
                  <Text style={[styles.pillText, { color: payTone.fg }]}>
                    {order.paymentStatus.replace('_', ' ')}
                  </Text>
                </View>
                <View style={[styles.pill, { backgroundColor: colors.card }]}>
                  <Text
                    style={[styles.pillText, { color: colors.textSecondary }]}
                  >
                    {order.shippingStatus.replace('_', ' ')}
                  </Text>
                </View>
              </View>

              <View style={styles.actions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    onQuickPrompt(
                      `Inspect order ${order.id} (#${order.orderNumber})`
                    )
                  }
                  style={[styles.btn, { backgroundColor: colors.primaryLight }]}
                >
                  <Text style={[styles.btnText, { color: colors.primary }]}>
                    Inspect
                  </Text>
                </Pressable>
                {canRemind && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      onQuickPrompt(
                        `Propose sending a payment reminder for order ${order.id} (#${order.orderNumber})`
                      )
                    }
                    style={[
                      styles.btn,
                      { backgroundColor: colors.warningLight },
                    ]}
                  >
                    <Text style={[styles.btnText, { color: colors.warning }]}>
                      Remind
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    onDismissSheet();
                    router.push(`/(admin)/order/${order.id}` as never);
                  }}
                  style={[
                    styles.btn,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                      borderWidth: 1,
                    },
                  ]}
                >
                  <Text style={[styles.btnText, { color: colors.text }]}>
                    Open
                  </Text>
                </Pressable>
              </View>
            </View>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: { fontSize: 15, fontWeight: '700' },
  scopeBadge: {
    borderRadius: RADIUS.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  scope: { fontSize: 11, fontWeight: '600' },
  empty: { fontSize: 13 },
  orderTile: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: SPACING.sm,
    gap: 6,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  orderLead: { flex: 1, gap: 2 },
  orderNum: { fontSize: 13, fontWeight: '700' },
  customer: { fontSize: 12 },
  amount: { fontSize: 13, fontWeight: '700' },
  badgesRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: {
    borderRadius: RADIUS.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  pillText: {
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'capitalize',
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.xs },
  btn: {
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
  },
  btnText: { fontSize: 12, fontWeight: '600' },
});
