import type { DailyBriefingOutput } from '@baci/shared/contracts';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { RADIUS, SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

interface BriefingCardProps {
  data: DailyBriefingOutput;
  onQuickPrompt: (prompt: string) => void;
}

function formatMoney(amount: number, currency: string): string {
  return `${currency} ${Math.round(amount).toLocaleString()}`;
}

function scopeBadgeText(
  scope: 'branch' | 'merchant_wide',
  branchName?: string | null
): string {
  if (scope === 'branch' && branchName) return branchName;
  if (scope === 'branch') return 'Branch';
  return 'Store-wide';
}

export function BriefingCard({ data, onQuickPrompt }: BriefingCardProps) {
  const { colors } = useTheme();
  const hasAnyAuthorized =
    data.orders.authorized ||
    data.failedCheckouts.authorized ||
    data.revenue.authorized ||
    data.lowStock.authorized;

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <Text style={[styles.title, { color: colors.text }]}>Daily Briefing</Text>

      {!hasAnyAuthorized ? (
        <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
          Your role does not have access to store metrics.
        </Text>
      ) : (
        <View style={styles.grid}>
          {data.revenue.authorized && (
            <View
              style={[
                styles.tile,
                { backgroundColor: colors.inputBg, borderColor: colors.border },
              ]}
            >
              <View style={styles.tileHeader}>
                <Text
                  style={[styles.tileLabel, { color: colors.textSecondary }]}
                >
                  Today Revenue
                </Text>
                <Text style={[styles.scopePill, { color: colors.primary }]}>
                  {scopeBadgeText(data.revenue.scope, data.revenue.branchName)}
                </Text>
              </View>
              <Text style={[styles.tileValue, { color: colors.text }]}>
                {data.revenue.unavailable
                  ? 'Temporarily unavailable'
                  : formatMoney(data.revenue.todayRevenue ?? 0, data.currency)}
              </Text>
              {!data.revenue.unavailable && (
                <Text style={[styles.tileSub, { color: colors.textSecondary }]}>
                  Month:{' '}
                  {formatMoney(data.revenue.monthRevenue ?? 0, data.currency)}
                </Text>
              )}
            </View>
          )}

          {data.orders.authorized && (
            <View
              style={[
                styles.tile,
                { backgroundColor: colors.inputBg, borderColor: colors.border },
              ]}
            >
              <View style={styles.tileHeader}>
                <Text
                  style={[styles.tileLabel, { color: colors.textSecondary }]}
                >
                  Orders
                </Text>
                <Text style={[styles.scopePill, { color: colors.primary }]}>
                  {scopeBadgeText(data.orders.scope, data.orders.branchName)}
                </Text>
              </View>
              <Text style={[styles.tileValue, { color: colors.text }]}>
                {data.orders.unavailable
                  ? 'Temporarily unavailable'
                  : `${data.orders.pendingCount ?? 0} pending`}
              </Text>
              {!data.orders.unavailable && (
                <Text style={[styles.tileSub, { color: colors.textSecondary }]}>
                  {data.orders.unpaidCount ?? 0} unpaid ·{' '}
                  {data.orders.processingCount ?? 0} processing
                </Text>
              )}
            </View>
          )}

          {data.failedCheckouts.authorized && (
            <View
              style={[
                styles.tile,
                { backgroundColor: colors.inputBg, borderColor: colors.border },
              ]}
            >
              <View style={styles.tileHeader}>
                <Text
                  style={[styles.tileLabel, { color: colors.textSecondary }]}
                >
                  Unpaid / Failed
                </Text>
                <Text style={[styles.scopePill, { color: colors.warning }]}>
                  {scopeBadgeText(
                    data.failedCheckouts.scope,
                    data.failedCheckouts.branchName
                  )}
                </Text>
              </View>
              <Text style={[styles.tileValue, { color: colors.text }]}>
                {data.failedCheckouts.unavailable
                  ? 'Temporarily unavailable'
                  : `${data.failedCheckouts.count ?? 0} orders`}
              </Text>
              {!data.failedCheckouts.unavailable && (
                <Text style={[styles.tileSub, { color: colors.textSecondary }]}>
                  {formatMoney(
                    data.failedCheckouts.totalAtRisk ?? 0,
                    data.currency
                  )}{' '}
                  at risk
                </Text>
              )}
            </View>
          )}

          {data.lowStock.authorized && (
            <View
              style={[
                styles.tile,
                { backgroundColor: colors.inputBg, borderColor: colors.border },
              ]}
            >
              <View style={styles.tileHeader}>
                <Text
                  style={[styles.tileLabel, { color: colors.textSecondary }]}
                >
                  Low Stock
                </Text>
                <Text
                  style={[styles.scopePill, { color: colors.textSecondary }]}
                >
                  {scopeBadgeText(
                    data.lowStock.scope,
                    data.lowStock.branchName
                  )}
                </Text>
              </View>
              <Text style={[styles.tileValue, { color: colors.text }]}>
                {data.lowStock.unavailable
                  ? 'Temporarily unavailable'
                  : `${data.lowStock.count ?? 0} items`}
              </Text>
              {!data.lowStock.unavailable && (
                <Text
                  numberOfLines={1}
                  style={[styles.tileSub, { color: colors.textSecondary }]}
                >
                  {(data.lowStock.sampleNames ?? []).join(', ') ||
                    'All stocked'}
                </Text>
              )}
            </View>
          )}
        </View>
      )}

      <View style={styles.actions}>
        {data.failedCheckouts.authorized &&
          (data.failedCheckouts.count ?? 0) > 0 && (
            <Pressable
              accessibilityRole="button"
              onPress={() => onQuickPrompt('Show unpaid and failed checkouts')}
              style={[styles.chip, { backgroundColor: colors.primaryLight }]}
            >
              <Text style={[styles.chipText, { color: colors.primary }]}>
                Follow Up Unpaid
              </Text>
            </Pressable>
          )}
        {data.lowStock.authorized && (data.lowStock.count ?? 0) > 0 && (
          <Pressable
            accessibilityRole="button"
            onPress={() => onQuickPrompt('Show low stock products')}
            style={[styles.chip, { backgroundColor: colors.warningLight }]}
          >
            <Text style={[styles.chipText, { color: colors.warning }]}>
              Inspect Low Stock
            </Text>
          </Pressable>
        )}
      </View>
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
  title: { fontSize: 15, fontWeight: '700' },
  emptyText: { fontSize: 13 },
  grid: { gap: SPACING.xs },
  tile: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: SPACING.sm,
    gap: 2,
  },
  tileHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  tileLabel: { fontSize: 12, fontWeight: '600' },
  scopePill: { fontSize: 11, fontWeight: '600' },
  tileValue: { fontSize: 16, fontWeight: '700' },
  tileSub: { fontSize: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.xs },
  chip: {
    borderRadius: RADIUS.full,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
  },
  chipText: { fontSize: 12, fontWeight: '600' },
});
