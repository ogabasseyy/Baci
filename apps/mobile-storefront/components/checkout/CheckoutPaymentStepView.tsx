import { useRef } from 'react';
import type { ScrollViewInstance } from 'react-native';
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { CheckoutSavingsRetryCard } from '@/components/checkout/CheckoutSavingsRetryCard';
import {
  PaymentMethodSelector,
  type PaymentMethodSelectorProps,
} from '@/components/checkout/PaymentMethodSelector';
import { RedvaultPaymentChoice } from '@/components/checkout/redvault/RedvaultPaymentChoice';
import type Colors from '@/constants/Colors';
import { checkoutScreenViewStyles as styles } from './CheckoutScreenView.styles';
import { walletTransferDescriptionOverride } from './wallet-transfer-description-override';

type ColorsScheme = (typeof Colors)['light'];

interface CheckoutPaymentStepViewProps {
  availablePaymentMethods: PaymentMethodSelectorProps['enabledMethods'];
  checkoutSavingsBalance: number;
  checkoutSavingsError: string | null;
  checkoutSavingsGoal: { id: string; title?: string } | null | undefined;
  colors: ColorsScheme;
  formContentPaddingBottom: number;
  hiddenPaymentMethods: PaymentMethodSelectorProps['hiddenMethods'];
  isDark: boolean;
  isLoadingCheckoutSavings: boolean;
  klumpDisabledReason: string | undefined;
  klumpLimits?: PaymentMethodSelectorProps['klumpLimits'];
  oxygenDisabledReason?: string;
  onRetrySavings: () => void;
  onSavingsToggle: NonNullable<PaymentMethodSelectorProps['onSavingsToggle']>;
  onSelectPayment: PaymentMethodSelectorProps['onSelectMethod'];
  onSelectPaymentTab: PaymentMethodSelectorProps['onSelectTab'];
  billingCompanyName?: string;
  onBillingCompanyNameChange?: (value: string) => void;
  invoiceDueDays?: PaymentMethodSelectorProps['invoiceDueDays'];
  onInvoiceDueDaysChange?: PaymentMethodSelectorProps['onInvoiceDueDaysChange'];
  payForMeDetails?: PaymentMethodSelectorProps['payForMeDetails'];
  onPayForMeDetailsChange?: PaymentMethodSelectorProps['onPayForMeDetailsChange'];
  onWalletToggle: NonNullable<PaymentMethodSelectorProps['onWalletToggle']>;
  redvaultAvailable: boolean;
  paymentTab: PaymentMethodSelectorProps['selectedTab'];
  podReasonMessage?: string | null;
  savingsSelection: PaymentMethodSelectorProps['savingsSelection'];
  selectedPayment: PaymentMethodSelectorProps['selectedMethod'];
  total: number;
  walletBalance: number;
  walletFundedBankTransferOptionEnabled: boolean;
  /** Ogabassey pilot, verdict unknown: say it's being checked. */
  walletFundedBankTransferChecking?: boolean;
  walletIsStoreCredit?: boolean;
  walletSelection: PaymentMethodSelectorProps['walletSelection'];
}

export function CheckoutPaymentStepView({
  availablePaymentMethods,
  checkoutSavingsBalance,
  checkoutSavingsError,
  checkoutSavingsGoal,
  colors,
  formContentPaddingBottom,
  hiddenPaymentMethods,
  isDark,
  isLoadingCheckoutSavings,
  klumpDisabledReason,
  klumpLimits,
  oxygenDisabledReason,
  onRetrySavings,
  onSavingsToggle,
  onSelectPayment,
  onSelectPaymentTab,
  billingCompanyName,
  onBillingCompanyNameChange,
  invoiceDueDays,
  onInvoiceDueDaysChange,
  payForMeDetails,
  onPayForMeDetailsChange,
  onWalletToggle,
  redvaultAvailable,
  paymentTab,
  podReasonMessage = null,
  savingsSelection,
  selectedPayment,
  total,
  walletBalance,
  walletFundedBankTransferOptionEnabled,
  walletFundedBankTransferChecking = false,
  walletIsStoreCredit,
  walletSelection,
}: CheckoutPaymentStepViewProps) {
  // Owns the payment-step ScrollView + a live scroll offset so the intent
  // accordion can scroll the just-selected card back into view when a sibling
  // card collapses. Kept in a ref (not state) to avoid re-renders on scroll.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollOffsetRef = useRef(0);
  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
  };

  return (
    <ScrollView
      ref={scrollRef}
      onScroll={handleScroll}
      scrollEventThrottle={16}
      style={styles.formContainer}
      contentContainerStyle={[
        styles.formContent,
        { paddingBottom: formContentPaddingBottom },
      ]}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>
          Payment Method
        </Text>
        <Text style={[styles.sectionSubtitle, { color: colors.textSecondary }]}>
          Choose how you want to pay for this order.
        </Text>
      </View>

      {checkoutSavingsError ? (
        <CheckoutSavingsRetryCard
          colors={colors}
          isDark={isDark}
          message={checkoutSavingsError}
          onRetry={onRetrySavings}
        />
      ) : null}

      <PaymentMethodSelector
        selectedMethod={selectedPayment}
        onSelectMethod={onSelectPayment}
        selectedTab={paymentTab}
        onSelectTab={onSelectPaymentTab}
        billingCompanyName={billingCompanyName}
        onBillingCompanyNameChange={onBillingCompanyNameChange}
        invoiceDueDays={invoiceDueDays}
        onInvoiceDueDaysChange={onInvoiceDueDaysChange}
        payForMeDetails={payForMeDetails}
        onPayForMeDetailsChange={onPayForMeDetailsChange}
        orderTotal={total}
        enabledMethods={availablePaymentMethods}
        hiddenMethods={hiddenPaymentMethods}
        klumpLimits={klumpLimits}
        // Coming back from Review remounts the step: keep any chosen method
        // visible, including a wallet-only or savings-only payment.
        initiallyCollapsed={
          !selectedPayment && !walletSelection?.use && !savingsSelection?.use
        }
        walletMode="orders"
        walletBalance={walletBalance}
        walletIsStoreCredit={walletIsStoreCredit}
        walletOrderTotal={total}
        walletSelection={walletSelection}
        onWalletToggle={onWalletToggle}
        savingsBalance={isLoadingCheckoutSavings ? 0 : checkoutSavingsBalance}
        savingsGoalId={checkoutSavingsGoal?.id ?? null}
        savingsGoalTitle={checkoutSavingsGoal?.title}
        savingsSelection={savingsSelection}
        onSavingsToggle={onSavingsToggle}
        methodDisabledReasons={{
          ...(klumpDisabledReason ? { klump: klumpDisabledReason } : {}),
          ...(oxygenDisabledReason ? { oxygen: oxygenDisabledReason } : {}),
        }}
        walletFundedBankTransferMode={
          walletFundedBankTransferOptionEnabled &&
          selectedPayment === 'bank_transfer'
        }
        methodLabelOverrides={
          walletFundedBankTransferOptionEnabled
            ? { bank_transfer: 'Bank transfer to wallet' }
            : undefined
        }
        methodDescriptionOverrides={walletTransferDescriptionOverride(
          walletFundedBankTransferOptionEnabled,
          walletFundedBankTransferChecking
        )}
        paymentScrollRef={scrollRef}
        paymentScrollOffsetRef={scrollOffsetRef}
      />
      <RedvaultPaymentChoice
        available={redvaultAvailable}
        selected={selectedPayment === 'uba_redvault'}
        status="idle"
        onSelect={() => onSelectPayment('uba_redvault')}
      />
      {podReasonMessage ? (
        <View
          style={{
            marginTop: 12,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.card,
            paddingHorizontal: 14,
            paddingVertical: 10,
          }}
        >
          <Text
            style={{
              fontSize: 12,
              lineHeight: 17,
              color: colors.textSecondary,
            }}
          >
            Pay on Delivery unavailable: {podReasonMessage}
          </Text>
        </View>
      ) : null}
    </ScrollView>
  );
}
