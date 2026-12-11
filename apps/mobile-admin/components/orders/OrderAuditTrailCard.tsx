import Ionicons from '@react-native-vector-icons/ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ThemeColors } from '@/constants/theme';
import type { OrderAuditEvent } from '@/hooks/orders/useOrderAuditEvents';
import { getTranslucentColor } from '@/lib/colors/sanitize-css-color';
import type {
  OrderAmendmentPayment,
  OrderAmendmentRefund,
} from './order-details.types';

interface OrderAuditTrailCardProps {
  colors: Pick<
    ThemeColors,
    | 'border'
    | 'card'
    | 'error'
    | 'success'
    | 'text'
    | 'textMuted'
    | 'textSecondary'
  >;
  events: OrderAuditEvent[];
  amendmentPayments?: OrderAmendmentPayment[];
  amendmentRefunds?: OrderAmendmentRefund[];
  formatPrice: (amount: number) => string;
  isError: boolean;
  formatDate: (value: string) => string;
  isLoading: boolean;
}

function labelValue(value: string): string {
  return value
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export function OrderAuditTrailCard({
  colors,
  events,
  amendmentPayments = [],
  amendmentRefunds = [],
  formatPrice,
  formatDate,
  isError,
  isLoading,
}: OrderAuditTrailCardProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const rows = [
    ...(isError || isLoading ? [] : events).map((event) => ({
      id: `audit:${event.id}`,
      amount: null,
      transactionDetails: [],
      title: labelValue(event.change_category),
      timestamp: event.created_at,
      detail:
        event.changed_fields.map(labelValue).join(', ') || 'Order details',
    })),
    ...amendmentPayments.map((payment) => ({
      id: `payment:${payment.id}`,
      title: `${payment.method} payment recorded`,
      timestamp: payment.recordedAt,
      detail: 'Item change top-up',
      amount: payment.amount,
      transactionDetails: [
        { label: 'Payment method', value: payment.method },
        { label: 'Status', value: 'Completed' },
      ],
    })),
    ...amendmentRefunds.map((refund) => ({
      id: `refund:${refund.id}`,
      title: refund.merchantRecorded ? 'Refund recorded' : 'Refund completed',
      timestamp: refund.recordedAt,
      detail:
        refund.method && !refund.merchantRecorded
          ? 'Verified refund'
          : 'Item change refund',
      amount: -refund.amount,
      transactionDetails: [
        { label: 'Status', value: 'Completed' },
        { label: 'Refund method', value: refund.method },
        { label: 'Refund provider', value: refund.provider },
        { label: 'Refund reference', value: refund.reference },
      ],
    })),
  ].sort(
    (left, right) =>
      (Date.parse(right.timestamp) || 0) - (Date.parse(left.timestamp) || 0)
  );

  if (!isLoading && !isError && rows.length === 0) {
    return null;
  }

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <Text style={[styles.title, { color: colors.text }]}>Audit trail</Text>

      {isError ? (
        <Text style={[styles.emptyText, { color: colors.textMuted }]}>
          Audit trail could not be loaded.
        </Text>
      ) : isLoading ? (
        <Text style={[styles.emptyText, { color: colors.textMuted }]}>
          Loading audit trail...
        </Text>
      ) : null}

      {rows.map((row) => {
        const amountColor =
          row.amount !== null && row.amount < 0 ? colors.error : colors.success;

        const expanded = expandedId === row.id;
        const dateLabel = Number.isFinite(Date.parse(row.timestamp))
          ? formatDate(row.timestamp)
          : 'Date unavailable';
        const amountLabel =
          row.amount === null
            ? null
            : `${row.amount < 0 ? '−' : '+'}${formatPrice(Math.abs(row.amount))}`;
        const summary = (
          <>
            <View style={styles.eventDetails}>
              <Text style={[styles.category, { color: colors.text }]}>
                {row.title}
              </Text>
              <Text style={[styles.fields, { color: colors.textSecondary }]}>
                {row.detail}
              </Text>
              <Text style={[styles.date, { color: colors.textMuted }]}>
                {dateLabel}
              </Text>
            </View>
            {amountLabel !== null && (
              <>
                <Text
                  style={[
                    styles.amount,
                    {
                      color: amountColor,
                      backgroundColor: getTranslucentColor(
                        amountColor,
                        colors.card,
                        0.12
                      ),
                    },
                  ]}
                >
                  {amountLabel}
                </Text>
                <Ionicons
                  name={expanded ? 'chevron-up' : 'chevron-down'}
                  color={colors.textMuted}
                  size={16}
                />
              </>
            )}
          </>
        );

        return (
          <View
            key={row.id}
            style={[styles.eventRow, { borderTopColor: colors.border }]}
          >
            {amountLabel === null ? (
              <View style={styles.eventSummary}>{summary}</View>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={row.title}
                accessibilityValue={{
                  text: `${amountLabel}, ${dateLabel}`,
                }}
                accessibilityState={{ expanded }}
                onPress={() => setExpandedId(expanded ? null : row.id)}
                style={styles.eventSummary}
              >
                {summary}
              </Pressable>
            )}
            {expanded && (
              <View
                style={[
                  styles.transactionDetails,
                  { borderTopColor: colors.border },
                ]}
              >
                {row.transactionDetails.map(({ label, value }) =>
                  value ? (
                    <View key={label} style={styles.transactionDetail}>
                      <Text
                        style={[styles.fields, { color: colors.textSecondary }]}
                      >
                        {label}
                      </Text>
                      <Text
                        selectable
                        style={[
                          styles.transactionValue,
                          { color: colors.text },
                        ]}
                      >
                        {value}
                      </Text>
                    </View>
                  ) : null
                )}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  amount: {
    borderRadius: 8,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 16,
    padding: 16,
  },
  category: {
    fontSize: 14,
    fontWeight: '700',
  },
  date: {
    fontSize: 12,
    fontWeight: '500',
  },
  emptyText: {
    fontSize: 13,
    marginTop: 12,
  },
  eventDetails: {
    flex: 1,
    gap: 3,
  },
  eventRow: {
    borderTopWidth: 1,
    marginTop: 12,
    paddingTop: 12,
  },
  eventSummary: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    minHeight: 44,
  },
  fields: {
    fontSize: 13,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
  },
  transactionDetail: {
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
  },
  transactionDetails: {
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
    marginTop: 10,
    paddingTop: 10,
  },
  transactionValue: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'right',
  },
});
