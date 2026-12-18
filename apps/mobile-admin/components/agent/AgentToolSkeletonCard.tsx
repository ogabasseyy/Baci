import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { RADIUS, SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

const TOOL_LOADING_LABELS: Record<string, string> = {
  getDailyBriefing: 'Building your daily briefing...',
  getFailedCheckouts: 'Checking unpaid & failed checkouts...',
  listOrders: 'Fetching your orders...',
  getOrderDetails: 'Loading order details...',
  searchProducts: 'Searching your inventory...',
  proposeOrderStatusUpdate: 'Preparing status update card...',
  proposeSelfFulfillOrder: 'Preparing self-fulfillment card...',
  proposePaymentReminder: 'Preparing payment reminder card...',
  proposeProductStockOrPriceAdjustment: 'Preparing inventory update card...',
  prepareManualOrderDraft: 'Building editable order draft...',
  prepareProductDraft: 'Building product listing draft...',
  navigateToScreen: 'Preparing navigation shortcut...',
};

function describeStreamingInput(
  toolName: string,
  input: unknown
): string | null {
  if (!input || typeof input !== 'object') return null;
  const record = input as Record<string, unknown>;
  if (toolName === 'listOrders') {
    const bits = [
      typeof record.paymentStatus === 'string'
        ? record.paymentStatus.replace('_', ' ')
        : null,
      typeof record.shippingStatus === 'string'
        ? record.shippingStatus.replace('_', ' ')
        : null,
      typeof record.search === 'string' && record.search.trim()
        ? `"${record.search.trim()}"`
        : null,
    ].filter(Boolean);
    return bits.length > 0 ? `Filter: ${bits.join(' · ')}` : null;
  }
  if (toolName === 'searchProducts') {
    if (typeof record.query === 'string' && record.query.trim()) {
      return `Query: "${record.query.trim()}"`;
    }
    if (record.lowStockOnly === true) {
      return 'Filter: low stock items';
    }
  }
  return null;
}

interface AgentToolSkeletonCardProps {
  toolName: string;
  input: unknown;
}

export function AgentToolSkeletonCard({
  toolName,
  input,
}: AgentToolSkeletonCardProps) {
  const { colors } = useTheme();
  const detail = describeStreamingInput(toolName, input);

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <View style={styles.header}>
        <ActivityIndicator color={colors.primary} size="small" />
        <View style={styles.textCol}>
          <Text style={[styles.title, { color: colors.text }]}>
            {TOOL_LOADING_LABELS[toolName] ?? `Working on ${toolName}...`}
          </Text>
          {detail ? (
            <Text style={[styles.detail, { color: colors.textSecondary }]}>
              {detail}
            </Text>
          ) : null}
        </View>
      </View>
      <View style={styles.rows}>
        <View style={[styles.line, { backgroundColor: colors.inputBg }]} />
        <View style={[styles.lineShort, { backgroundColor: colors.inputBg }]} />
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  textCol: {
    flex: 1,
    gap: 2,
  },
  rows: {
    gap: 6,
  },
  line: {
    height: 12,
    borderRadius: RADIUS.sm,
    width: '100%',
  },
  lineShort: {
    height: 12,
    borderRadius: RADIUS.sm,
    width: '68%',
  },
  title: { fontSize: 13, fontWeight: '600' },
  detail: { fontSize: 11 },
});
