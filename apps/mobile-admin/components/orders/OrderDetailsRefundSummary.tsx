import { Text, View } from 'react-native';
import type { ThemeColors } from '@/constants/theme';
import type { OrderAmendmentRefund } from './order-details.types';
import { orderDetailsItemsStyles as styles } from './order-details-items.styles';

export function OrderDetailsRefundSummary({
  amountPaid,
  amendmentRefunds,
  colors,
  formatPrice,
}: {
  amountPaid: number;
  amendmentRefunds: OrderAmendmentRefund[];
  colors: ThemeColors;
  formatPrice: (amount: number) => string;
}) {
  const refundedMinor = amendmentRefunds.reduce(
    (sum, refund) => sum + Math.round(refund.amount * 100),
    0
  );
  const netPaid = (Math.round(amountPaid * 100) - refundedMinor) / 100;
  if (refundedMinor <= 0) return null;
  return (
    <>
      <View style={styles.summaryRow}>
        <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>
          Refunded
        </Text>
        <Text style={[styles.summaryValue, { color: colors.error }]}>
          {`−${formatPrice(refundedMinor / 100)}`}
        </Text>
      </View>
      <View style={[styles.divider, { backgroundColor: colors.border }]} />
      <View style={styles.summaryRow}>
        <Text style={[styles.totalLabel, { color: colors.text }]}>
          Net Paid
        </Text>
        <Text style={[styles.totalLabel, { color: colors.text }]}>
          {netPaid >= 0 ? formatPrice(netPaid) : 'Unavailable'}
        </Text>
      </View>
      {netPaid < 0 && (
        <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>
          Recorded refunds exceed the amount paid.
        </Text>
      )}
    </>
  );
}
