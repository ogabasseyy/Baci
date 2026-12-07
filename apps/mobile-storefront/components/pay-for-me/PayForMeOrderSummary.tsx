import Ionicons from '@react-native-vector-icons/ionicons';
import { Text, View } from 'react-native';
import type Colors from '@/constants/Colors';
import { BRAND } from '@/constants/Colors';
import {
  formatPayForMeAmount,
  type MobilePayForMeRequest,
} from './pay-for-me-api';
import { payForMePayerStyles as styles } from './pay-for-me-payer.styles';

type ThemeColors = (typeof Colors)['light'];

export function PayForMeOrderSummary({
  colors,
  data,
  amountText,
  verifyingPayment = false,
  errorMessage = null,
}: {
  colors: ThemeColors;
  data: MobilePayForMeRequest;
  amountText: string;
  verifyingPayment?: boolean;
  errorMessage?: string | null;
}) {
  return (
    <>
      <View
        style={[
          styles.card,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.eyebrow, { color: BRAND.primary }]}>
          {data.merchant.business_name} · Order #{data.order_number}
        </Text>
        <Text style={[styles.heading, { color: colors.text }]}>
          {data.requester_display_name} wants you to pay for their order
        </Text>
        {data.note ? (
          <View
            style={[
              styles.noteBox,
              {
                backgroundColor: colors.background,
                borderColor: colors.border,
              },
            ]}
          >
            <Text style={[styles.noteText, { color: colors.textSecondary }]}>
              &ldquo;{data.note}&rdquo;
            </Text>
          </View>
        ) : null}
        {data.items.map((item) => (
          <View
            key={item.id}
            style={[styles.itemRow, { borderColor: colors.border }]}
          >
            <View style={styles.flexOne}>
              <Text style={[styles.itemName, { color: colors.text }]}>
                {item.name}
              </Text>
              <Text style={[styles.itemMeta, { color: colors.textSecondary }]}>
                Qty {item.quantity}
                {item.variant_name ? ` · ${item.variant_name}` : ''}
              </Text>
            </View>
            <Text style={[styles.itemPrice, { color: colors.text }]}>
              {formatPayForMeAmount(item.price * item.quantity, data.currency)}
            </Text>
          </View>
        ))}
        <View style={styles.totalRow}>
          <Text style={[styles.totalLabel, { color: colors.text }]}>
            {data.is_paid ? 'Total Paid' : 'Amount to Pay'}
          </Text>
          <Text style={[styles.totalValue, { color: colors.text }]}>
            {data.is_paid
              ? formatPayForMeAmount(data.total, data.currency)
              : amountText}
          </Text>
        </View>
      </View>

      {data.is_paid ? (
        <View
          style={[
            styles.card,
            styles.centerCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Ionicons name="checkmark-circle" size={44} color={colors.success} />
          <Text style={[styles.heading, { color: colors.text }]}>
            Payment Completed
          </Text>
          <Text style={[styles.centerText, { color: colors.textSecondary }]}>
            Order #{data.order_number} for {data.requester_display_name} has
            already been paid.
          </Text>
        </View>
      ) : data.is_expired && verifyingPayment ? (
        <View
          style={[
            styles.card,
            styles.centerCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Ionicons name="time-outline" size={44} color={BRAND.primary} />
          <Text style={[styles.heading, { color: colors.text }]}>
            Confirming Your Payment
          </Text>
          <Text style={[styles.centerText, { color: colors.textSecondary }]}>
            Checking the status of your submitted payment. Please wait a moment.
          </Text>
        </View>
      ) : data.is_cancelled || data.is_expired ? (
        <View
          style={[
            styles.card,
            styles.centerCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Ionicons name="alert-circle" size={44} color={colors.warning} />
          <Text style={[styles.heading, { color: colors.text }]}>
            {data.is_cancelled ? 'Order Cancelled' : 'Payment Link Expired'}
          </Text>
          <Text style={[styles.centerText, { color: colors.textSecondary }]}>
            {data.is_cancelled
              ? 'This order has been cancelled and no longer requires payment.'
              : `This link has expired. Ask ${data.requester_display_name} to send a new Pay for Me link.`}
          </Text>
          {!data.is_cancelled && errorMessage ? (
            <Text
              accessibilityRole="alert"
              style={[styles.centerText, { color: colors.error, marginTop: 4 }]}
            >
              {errorMessage}
            </Text>
          ) : null}
        </View>
      ) : null}
    </>
  );
}
