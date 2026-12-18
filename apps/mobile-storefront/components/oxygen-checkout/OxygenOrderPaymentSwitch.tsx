import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CheckoutPaymentOverlays } from '@/components/checkout/CheckoutPaymentOverlays';
import { getPaymentTabForMethod } from '@/components/checkout/checkout-step-helpers';
import {
  PaymentMethodSelector,
  type PaymentMethodType,
  type PaymentTab,
} from '@/components/checkout/PaymentMethodSelector';
import { useCheckoutCryptoPayment } from '@/components/checkout/use-checkout-crypto-payment';
import { useProformaInvoiceState } from '@/components/checkout/use-proforma-invoice-state';
import {
  getEnabledPaymentMethods,
  useMerchantPaymentSettings,
} from '@/hooks/useMerchantPaymentSettings';
import {
  getKlumpDisabledReason,
  shouldHideKlumpPaymentMethod,
} from '@/lib/klump-checkout';
import { switchSavedOxygenOrderPayment } from '@/services/oxygen/switch-order-payment';
import { formatPrice } from '@/stores/cart-store';
import { OxygenButton, useOxygenColors } from './OxygenFormPrimitives';

interface OxygenOrderPaymentSwitchProps {
  orderId: string;
  merchantId: string;
  userId: string;
  orderNumber?: string;
  total: number;
  payableTotal: number;
  currency?: string;
  trackingToken?: string;
  customerEmail?: string;
  customerName?: string;
  customerPhone?: string;
  onBack: () => void;
}

export function OxygenOrderPaymentSwitch({
  orderId,
  merchantId,
  userId,
  orderNumber,
  total,
  payableTotal,
  currency,
  trackingToken,
  customerEmail,
  customerName,
  customerPhone,
  onBack,
}: OxygenOrderPaymentSwitchProps) {
  const colors = useOxygenColors();
  const { data: paymentSettings } = useMerchantPaymentSettings();
  const [selectedPayment, setSelectedPayment] =
    useState<PaymentMethodType | null>(null);
  const [selectedTab, setSelectedTab] = useState<PaymentTab | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isOrderInFlight = useRef(false);
  const proformaInvoice = useProformaInvoiceState();
  const crypto = useCheckoutCryptoPayment({
    isOrderInFlight,
    setIsProcessing,
    total: payableTotal,
  });

  const enabledMethods: PaymentMethodType[] = Array.from(
    new Set<PaymentMethodType>([
      ...getEnabledPaymentMethods(paymentSettings),
      'invoice',
      'payforme',
    ])
  );
  const hiddenMethods: PaymentMethodType[] = [
    'oxygen',
    'uba_redvault',
    'pay_on_delivery',
    ...(shouldHideKlumpPaymentMethod(paymentSettings, payableTotal)
      ? (['klump'] as const)
      : []),
  ];
  const klumpDisabledReason = getKlumpDisabledReason(
    paymentSettings,
    payableTotal
  );
  const displayOrderNumber =
    orderNumber?.trim() || orderId.slice(0, 8).toUpperCase();

  const handleSelectTab = (tab: PaymentTab) => {
    setSelectedTab(tab);
    setError(null);
    if (selectedPayment && getPaymentTabForMethod(selectedPayment) !== tab) {
      setSelectedPayment(null);
    }
  };

  const handleSelectMethod = (method: PaymentMethodType) => {
    setSelectedPayment(method);
    setSelectedTab(getPaymentTabForMethod(method));
    setError(null);
  };

  const handleContinue = async () => {
    if (!selectedPayment || isProcessing || isOrderInFlight.current) return;
    isOrderInFlight.current = true;
    setIsProcessing(true);
    setError(null);
    try {
      await switchSavedOxygenOrderPayment({
        orderId,
        merchantId,
        userId,
        trackingToken,
        customerEmail,
        customerName,
        customerPhone,
        orderNumber,
        total,
        payableTotal,
        currency,
        selectedPayment,
        billingCompanyName: proformaInvoice.billingCompanyName,
        invoiceDueDays: proformaInvoice.invoiceDueDays,
        setIsProcessing,
        setPendingCryptoOrder: crypto.setPendingOrder,
        setShowCryptoSelection: crypto.setShowCryptoSelection,
      });
    } catch (failure) {
      setError(
        failure instanceof Error && failure.message
          ? failure.message
          : 'Could not switch payment method. Please try again.'
      );
      setIsProcessing(false);
    } finally {
      isOrderInFlight.current = false;
    }
  };

  return (
    <View style={styles.container}>
      <View
        style={[
          styles.summaryCard,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.heading, { color: colors.text }]}>
          Choose another payment method
        </Text>
        <Text style={[styles.orderBadge, { color: colors.textSecondary }]}>
          {`Order #${displayOrderNumber}`}
        </Text>
        <Text style={[styles.amountText, { color: colors.text }]}>
          {`Amount due: ${formatPrice(payableTotal)}`}
        </Text>
        <Text style={[styles.caption, { color: colors.textSecondary }]}>
          Your saved order details and shipping address stay preserved.
        </Text>
      </View>

      {error ? (
        <Text
          accessibilityRole="alert"
          style={[styles.errorText, { color: colors.error }]}
        >
          {error}
        </Text>
      ) : null}

      <PaymentMethodSelector
        selectedMethod={selectedPayment}
        onSelectMethod={handleSelectMethod}
        selectedTab={selectedTab}
        onSelectTab={handleSelectTab}
        orderTotal={payableTotal}
        enabledMethods={enabledMethods}
        hiddenMethods={hiddenMethods}
        walletMode="off"
        initiallyCollapsed
        klumpLimits={{
          minAmount: paymentSettings?.klump_min_amount,
          maxAmount: paymentSettings?.klump_max_amount,
        }}
        methodDisabledReasons={
          klumpDisabledReason ? { klump: klumpDisabledReason } : undefined
        }
        billingCompanyName={proformaInvoice.billingCompanyName}
        onBillingCompanyNameChange={proformaInvoice.setBillingCompanyName}
        invoiceDueDays={proformaInvoice.invoiceDueDays}
        onInvoiceDueDaysChange={proformaInvoice.setInvoiceDueDays}
      />

      <View style={styles.actions}>
        <OxygenButton
          title={isProcessing ? 'Preparing payment…' : 'Continue to payment'}
          disabled={!selectedPayment || isProcessing}
          loading={isProcessing}
          onPress={() => void handleContinue()}
        />
        <OxygenButton
          title="Back"
          secondary
          disabled={isProcessing}
          onPress={onBack}
        />
      </View>

      <CheckoutPaymentOverlays
        crypto={crypto}
        clearCart={async () => undefined}
        colors={colors}
        isProcessing={isProcessing}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 16,
  },
  summaryCard: {
    borderRadius: 16,
    borderWidth: 1,
    gap: 6,
    padding: 16,
  },
  heading: {
    fontSize: 20,
    fontWeight: '700',
  },
  orderBadge: {
    fontSize: 13,
    fontWeight: '600',
  },
  amountText: {
    fontSize: 16,
    fontWeight: '700',
  },
  caption: {
    fontSize: 13,
    lineHeight: 19,
  },
  errorText: {
    fontSize: 14,
    lineHeight: 20,
  },
  actions: {
    gap: 12,
    paddingBottom: 16,
  },
});
