import { Text, View } from 'react-native';
import type { ThemeColors } from '@/constants/theme';
import { orderDetailsItemsStyles as styles } from './order-details-items.styles';

export function OrderDetailsRefundSummary({
  amountPaid,
  amountRefunded,
  colors,
  formatPrice,
}: {
  amountPaid: number;
  amountRefunded: number;
  colors: ThemeColors;
  formatPrice: (amount: number) => string;
}) {
  const refundedMinor = Math.round(amountRefunded * 100);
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
