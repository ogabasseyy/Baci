import { useState } from 'react';
import {
  type StyleProp,
  Text,
  TextInput,
  type TextStyle,
  View,
} from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import type { AmendmentPreview } from '@/lib/paid-order-amendment-api';
import { PAYMENT_METHODS as CREATE_ORDER_PAYMENT_METHODS } from './new-order.shared';
import { PaidOrderChangeAction } from './PaidOrderChangeAction';
import { PaidOrderChangeComparison } from './PaidOrderChangeComparison';
import { PaidOrderPaymentMethodOption } from './PaidOrderPaymentMethodOption';

const PAYMENT_METHODS = CREATE_ORDER_PAYMENT_METHODS.map((method) =>
  method.id === 'transfer'
    ? { ...method, id: 'bank_transfer' as const, label: 'Bank transfer' }
    : method
);

type PaymentMethod = (typeof PAYMENT_METHODS)[number]['id'];

interface Props {
  preview: AmendmentPreview;
  section?: 'comparison' | 'payment' | 'all';
  formatPrice: (amount: number) => string;
  inputStyle: StyleProp<TextStyle>;
  busy: boolean;
  canRefund: boolean;
  evidence: { id: string; select: (id: string) => void };
  staffPayment: {
    method: PaymentMethod | null;
    selectMethod: (method: PaymentMethod) => void;
    receiptReference: string;
    setReceiptReference: (reference: string) => void;
  };
}

export function PaidOrderChangePreview({
  preview,
  section = 'all',
  formatPrice,
  inputStyle,
  busy,
  canRefund,
  evidence,
  staffPayment,
}: Props) {
  const { colors } = useTheme();
  const money = (minor: number) => formatPrice(minor / 100);
  const isRefund = preview.adjustmentMinor < 0;
  const canRecordMerchantDelta =
    preview.canRecordMerchantDelta === true && preview.adjustmentMinor !== 0;
  const canRecordStaffTopUp = preview.canRecordStaffTopUp === true;
  const requiresEvidence =
    preview.adjustmentMinor > 0 && preview.bankEvidence !== undefined;
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const [methodMenuOpen, setMethodMenuOpen] = useState(false);
  const currentMethod = PAYMENT_METHODS.find((entry) => entry.id === method);
  const matches = canRecordMerchantDelta
    ? []
    : (preview.bankEvidence?.filter(
        (entry) => (entry.method ?? 'bank_transfer') === method
      ) ?? []);
  const manualMethod = method !== null && staffPayment.method === method;
  const referenceTooLong = staffPayment.receiptReference.trim().length > 100;
  const referenceLabel =
    method === 'bank_transfer'
      ? 'Bank transfer reference'
      : 'POS receipt reference';
  const showPaymentOptions = canRecordMerchantDelta
    ? !isRefund || canRefund
    : preview.adjustmentMinor > 0 && (canRecordStaffTopUp || requiresEvidence);

  function chooseMethod(next: PaymentMethod) {
    setMethodMenuOpen(false);
    setMethod(next);
    if (
      canRecordMerchantDelta ||
      (canRecordStaffTopUp && next !== 'bank_transfer')
    ) {
      if (staffPayment.method !== next) staffPayment.selectMethod(next);
    } else if (next !== method) {
      evidence.select('');
    }
  }

  return (
    <>
      {section !== 'payment' && (
        <PaidOrderChangeComparison preview={preview} money={money} />
      )}
      {section !== 'comparison' && (
        <>
          {preview.adjustmentMinor > 0 &&
            preview.bankEvidence === undefined &&
            !canRecordStaffTopUp &&
            !canRecordMerchantDelta && (
              <Text style={{ color: colors.textSecondary }}>
                Balance due {money(preview.adjustmentMinor)}. Fulfillment will
                be held until the extra payment is recorded.
              </Text>
            )}
          {showPaymentOptions && (
            <>
              <Text
                accessibilityRole="header"
                style={{
                  color: colors.text,
                  fontSize: 17,
                  fontWeight: '700',
                }}
              >
                {isRefund
                  ? 'How did you refund the customer?'
                  : 'How did the customer pay?'}
              </Text>
              <PaidOrderPaymentMethodOption
                label={currentMethod?.label ?? 'Choose payment method'}
                icon={currentMethod?.icon ?? 'wallet-outline'}
                colors={colors}
                selected={false}
                disabled={busy}
                expanded={methodMenuOpen}
                onPress={() => setMethodMenuOpen(!methodMenuOpen)}
              />
              {methodMenuOpen && (
                <View
                  style={{
                    borderColor: colors.border,
                    borderWidth: 1,
                    borderRadius: 12,
                    overflow: 'hidden',
                  }}
                >
                  {PAYMENT_METHODS.map((entry) => (
                    <PaidOrderPaymentMethodOption
                      key={entry.id}
                      label={entry.label}
                      icon={entry.icon}
                      colors={colors}
                      selected={method === entry.id}
                      disabled={
                        busy ||
                        (entry.id !== 'bank_transfer' &&
                          !canRecordMerchantDelta &&
                          !canRecordStaffTopUp &&
                          !preview.bankEvidence?.some(
                            (payment) => payment.method === entry.id
                          ))
                      }
                      onPress={() => chooseMethod(entry.id)}
                    />
                  ))}
                </View>
              )}
              {!canRecordMerchantDelta &&
              !canRecordStaffTopUp &&
              preview.bankEvidence?.length ? (
                <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                  A verified payment is already attached. Choose its method to
                  match it.
                </Text>
              ) : null}
              {!canRecordMerchantDelta &&
                method === 'bank_transfer' &&
                !matches.length && (
                  <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: colors.textSecondary }}
                  >
                    No verified bank transfer is attached. Finance must verify
                    the incoming payment before this change can be confirmed.
                  </Text>
                )}
              {method === 'cash' && manualMethod && (
                <Text style={{ color: colors.textSecondary }}>
                  Confirm that you {isRefund ? 'refunded' : 'received'}{' '}
                  {money(Math.abs(preview.adjustmentMinor))} in cash.
                </Text>
              )}
              {manualMethod &&
                (method === 'pos' ||
                  (canRecordMerchantDelta && method === 'bank_transfer')) && (
                  <>
                    <TextInput
                      accessibilityLabel={referenceLabel}
                      placeholder={referenceLabel}
                      placeholderTextColor={colors.textMuted}
                      autoCapitalize={
                        canRecordMerchantDelta ? 'none' : 'characters'
                      }
                      autoCorrect={false}
                      maxLength={canRecordMerchantDelta ? undefined : 100}
                      editable={!busy}
                      value={staffPayment.receiptReference}
                      onChangeText={staffPayment.setReceiptReference}
                      style={inputStyle}
                    />
                    <Text
                      accessibilityLiveRegion="polite"
                      style={{
                        color: referenceTooLong
                          ? colors.error
                          : colors.textMuted,
                      }}
                    >
                      {referenceTooLong
                        ? 'The reference must be 100 characters or fewer.'
                        : 'Start with a letter or number; use 8–100 total characters from letters, numbers, _, ., /, :, or -.'}
                    </Text>
                  </>
                )}
              {matches.length > 0 && (
                <>
                  <Text
                    accessibilityRole="header"
                    style={{ color: colors.text, fontWeight: '600' }}
                  >
                    Match a payment already received
                  </Text>
                  {matches.map((entry) => {
                    const methodLabel = PAYMENT_METHODS.find(
                      (candidate) =>
                        candidate.id === (entry.method ?? 'bank_transfer')
                    )?.label;
                    const label = `${methodLabel} · ${money(entry.amountMinor)}`;
                    return (
                      <PaidOrderChangeAction
                        key={entry.id}
                        label={label}
                        detail={entry.id}
                        accessibilityLabel={`${label} · ${entry.id}`}
                        onPress={() => evidence.select(entry.id)}
                        disabled={busy}
                        selected={evidence.id === entry.id}
                      />
                    );
                  })}
                </>
              )}
            </>
          )}
          {preview.adjustmentMinor < 0 && !canRefund && (
            <Text style={{ color: colors.textSecondary }}>
              A staff member with refund permission must confirm.
            </Text>
          )}
        </>
      )}
    </>
  );
}
