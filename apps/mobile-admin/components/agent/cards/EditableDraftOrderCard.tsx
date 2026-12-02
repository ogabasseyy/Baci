import type {
  CreateManualOrderResponse,
  ManualOrderDraft,
} from '@baci/shared/contracts';
import { useQueryClient } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { invalidateMerchantAgentOrderQueries } from '@/hooks/agent/invalidate-agent-queries';
import { useTheme } from '@/hooks/useTheme';
import { apiClient } from '@/lib/api-client';
import { agentCardStyles as styles } from './agent-card-styles';

interface EditableDraftOrderCardProps {
  draft: ManualOrderDraft;
  merchantId: string;
  onDismissSheet: () => void;
}

const PAYMENT_STATUSES = ['unpaid', 'partially_paid', 'paid'] as const;

export function EditableDraftOrderCard({
  draft,
  merchantId,
  onDismissSheet,
}: EditableDraftOrderCardProps) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const idempotencyKeyRef = useRef<string>(Crypto.randomUUID());

  const [customerName, setCustomerName] = useState(draft.customerName);
  const [customerPhone, setCustomerPhone] = useState(draft.customerPhone ?? '');
  const [paymentStatus, setPaymentStatus] = useState<
    'unpaid' | 'partially_paid' | 'paid'
  >(draft.paymentStatus);
  const [partialAmountText, setPartialAmountText] = useState(
    draft.partialAmount !== undefined ? String(draft.partialAmount) : ''
  );
  const [notes, setNotes] = useState(draft.notes ?? '');
  const [phase, setPhase] = useState<
    'editing' | 'submitting' | 'created' | 'error'
  >('editing');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdOrder, setCreatedOrder] =
    useState<CreateManualOrderResponse | null>(null);

  const subtotal = draft.items.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0
  );
  const total = Math.max(
    0,
    subtotal - draft.discountAmount + draft.shippingFee + draft.taxAmount
  );

  const handleSubmit = async () => {
    if (!customerName.trim() || phase === 'submitting' || phase === 'created') {
      return;
    }

    let partialAmount: number | undefined;
    if (paymentStatus === 'partially_paid') {
      const trimmedPartial = partialAmountText.trim();
      const parsedPartial = Number(trimmedPartial);
      if (
        !trimmedPartial ||
        !Number.isFinite(parsedPartial) ||
        parsedPartial <= 0 ||
        parsedPartial >= total
      ) {
        setErrorMsg(
          'Enter a partial payment amount greater than 0 and less than the order total.'
        );
        return;
      }
      partialAmount = parsedPartial;
    }

    setPhase('submitting');
    setErrorMsg(null);

    try {
      const response = await apiClient<CreateManualOrderResponse>(
        '/api/merchant/agent/actions/create-order',
        {
          method: 'POST',
          headers: { 'x-merchant-id': merchantId },
          body: JSON.stringify({
            idempotencyKey: idempotencyKeyRef.current,
            customerId: draft.customerId ?? null,
            customerName: customerName.trim(),
            customerEmail: draft.customerEmail ?? null,
            customerPhone: customerPhone.trim() || null,
            branchId: draft.branchId ?? null,
            currency: draft.currency,
            paymentStatus,
            partialAmount,
            paymentMethod:
              paymentStatus === 'unpaid'
                ? null
                : (draft.paymentMethod ?? 'bank_transfer'),
            discountAmount: draft.discountAmount,
            shippingFee: draft.shippingFee,
            taxAmount: draft.taxAmount,
            notes: notes.trim() || null,
            items: draft.items,
          }),
        }
      );

      setCreatedOrder(response);
      setPhase('created');
      invalidateMerchantAgentOrderQueries(queryClient, response.orderId);
    } catch (err) {
      setPhase('error');
      setErrorMsg(
        err instanceof Error ? err.message : 'Order creation failed. Tap Retry.'
      );
    }
  };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.primary },
      ]}
    >
      <Text style={[styles.title, { color: colors.text }]}>
        Manual Order Draft
      </Text>

      <TextInput
        editable={phase !== 'created'}
        onChangeText={setCustomerName}
        placeholder="Customer name"
        placeholderTextColor={colors.placeholder}
        style={[
          styles.input,
          {
            backgroundColor: colors.inputBg,
            borderColor: colors.border,
            color: colors.text,
          },
        ]}
        value={customerName}
      />

      <TextInput
        editable={phase !== 'created'}
        keyboardType="phone-pad"
        onChangeText={setCustomerPhone}
        placeholder="Customer phone (optional)"
        placeholderTextColor={colors.placeholder}
        style={[
          styles.input,
          {
            backgroundColor: colors.inputBg,
            borderColor: colors.border,
            color: colors.text,
          },
        ]}
        value={customerPhone}
      />

      <View style={styles.pillRow}>
        {PAYMENT_STATUSES.map((status) => {
          const active = paymentStatus === status;
          return (
            <Pressable
              key={status}
              accessibilityRole="button"
              disabled={phase === 'created'}
              onPress={() => setPaymentStatus(status)}
              style={[
                styles.statusPill,
                {
                  backgroundColor: active ? colors.primary : colors.inputBg,
                },
              ]}
            >
              <Text
                style={[
                  styles.pillText,
                  { color: active ? colors.textOnPrimary : colors.text },
                ]}
              >
                {status.replace('_', ' ')}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {paymentStatus === 'partially_paid' && (
        <TextInput
          editable={phase !== 'created'}
          keyboardType="decimal-pad"
          onChangeText={setPartialAmountText}
          placeholder={`Partial payment amount (${draft.currency})`}
          placeholderTextColor={colors.placeholder}
          style={[
            styles.input,
            {
              backgroundColor: colors.inputBg,
              borderColor: colors.border,
              color: colors.text,
            },
          ]}
          value={partialAmountText}
        />
      )}

      <View style={[styles.itemsBox, { borderTopColor: colors.border }]}>
        {draft.items.map((item) => (
          <View
            key={`${item.productId ?? item.name}-${item.variantId ?? 'base'}-${item.price}-${item.quantity}`}
            style={styles.itemRow}
          >
            <Text style={[styles.itemName, { color: colors.text }]}>
              {item.quantity}x {item.name}
            </Text>
            <Text style={[styles.itemPrice, { color: colors.textSecondary }]}>
              {draft.currency}{' '}
              {Math.round(item.price * item.quantity).toLocaleString()}
            </Text>
          </View>
        ))}
        <Text style={[styles.total, { color: colors.text }]}>
          Total: {draft.currency} {Math.round(total).toLocaleString()}
        </Text>
      </View>

      <TextInput
        editable={phase !== 'created'}
        onChangeText={setNotes}
        placeholder="Order notes (optional)"
        placeholderTextColor={colors.placeholder}
        style={[
          styles.input,
          {
            backgroundColor: colors.inputBg,
            borderColor: colors.border,
            color: colors.text,
          },
        ]}
        value={notes}
      />

      {errorMsg && (
        <Text style={[styles.errorText, { color: colors.error }]}>
          {errorMsg}
        </Text>
      )}

      {phase === 'created' && createdOrder ? (
        <View style={styles.successBox}>
          <Text style={[styles.successText, { color: colors.success }]}>
            Order #{createdOrder.orderNumber} created (
            {createdOrder.outcome === 'replay' ? 'recovered' : 'saved'}).
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              onDismissSheet();
              router.push(`/(admin)/order/${createdOrder.orderId}` as never);
            }}
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={[styles.primaryText, { color: colors.textOnPrimary }]}>
              Open Order
            </Text>
          </Pressable>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          disabled={phase === 'submitting'}
          onPress={() => void handleSubmit()}
          style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
        >
          {phase === 'submitting' ? (
            <ActivityIndicator color={colors.textOnPrimary} size="small" />
          ) : (
            <Text style={[styles.primaryText, { color: colors.textOnPrimary }]}>
              {phase === 'error' ? 'Retry Create Order' : 'Create Order'}
            </Text>
          )}
        </Pressable>
      )}
    </View>
  );
}
