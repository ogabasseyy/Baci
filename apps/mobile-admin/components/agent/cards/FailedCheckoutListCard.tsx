import type { FailedCheckoutListOutput } from '@baci/shared/contracts';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { RADIUS, SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

interface FailedCheckoutListCardProps {
  data: FailedCheckoutListOutput;
  onQuickPrompt: (prompt: string) => void;
  onDismissSheet: () => void;
}

export function FailedCheckoutListCard({
  data,
  onQuickPrompt,
  onDismissSheet,
}: FailedCheckoutListCardProps) {
  const { colors } = useTheme();
  const scopeLabel =
    data.scope === 'branch' && data.branchName
      ? data.branchName
      : data.scope === 'branch'
        ? 'Branch'
        : 'Store-wide';

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.text }]}>
          Unpaid & Failed Checkouts ({data.items.length})
        </Text>
        <Text style={[styles.scope, { color: colors.warning }]}>
          {scopeLabel}
        </Text>
      </View>

      {data.items.length === 0 ? (
        <Text style={[styles.empty, { color: colors.textSecondary }]}>
          No unpaid or failed checkouts found.
        </Text>
      ) : (
        data.items.slice(0, 6).map((item) => {
          const balance = Math.max(0, item.total - item.amountPaid);
          return (
            <View
              key={item.orderId}
              style={[styles.row, { borderTopColor: colors.border }]}
            >
              <View style={styles.info}>
                <Text style={[styles.orderNum, { color: colors.text }]}>
                  #{item.orderNumber} · {item.customerName}
                </Text>
                <Text style={[styles.meta, { color: colors.textSecondary }]}>
                  {item.currency} {Math.round(balance).toLocaleString()} due
                  {item.failureReason ? ` · ${item.failureReason}` : ''}
                </Text>
              </View>
              <View style={styles.rowActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    onQuickPrompt(
                      `Propose sending a payment reminder for order ${item.orderId} (#${item.orderNumber})`
                    )
                  }
                  style={[styles.btn, { backgroundColor: colors.primaryLight }]}
                >
                  <Text style={[styles.btnText, { color: colors.primary }]}>
                    Remind
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    onDismissSheet();
                    router.push(`/(admin)/order/${item.orderId}` as never);
                  }}
                  style={[styles.btn, { backgroundColor: colors.inputBg }]}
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
    gap: SPACING.xs,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: { fontSize: 15, fontWeight: '700' },
  scope: { fontSize: 11, fontWeight: '600' },
  empty: { fontSize: 13 },
  row: {
    borderTopWidth: 1,
    paddingTop: SPACING.xs,
    gap: 6,
  },
  info: { gap: 2 },
  orderNum: { fontSize: 13, fontWeight: '600' },
  meta: { fontSize: 12 },
  rowActions: { flexDirection: 'row', gap: SPACING.xs },
  btn: {
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
  },
  btnText: { fontSize: 12, fontWeight: '600' },
});
