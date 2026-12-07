import { useEffect, useState } from 'react';
import type { CheckoutStep } from '@/components/checkout/CheckoutStepper';
import {
  buildAvailableCheckoutPaymentMethods,
  getPaymentTabForMethod,
} from '@/components/checkout/checkout-step-helpers';
import type {
  PaymentMethodType,
  PaymentTab,
} from '@/components/checkout/PaymentMethodSelector';
import { useCheckoutSavings } from '@/hooks/use-checkout-savings';
import { usePiggyvestCapabilityNow } from '@/hooks/use-piggyvest-capability-now';
import { usePiggyvestPossible } from '@/hooks/use-piggyvest-possible';
import { useWallet } from '@/hooks/use-wallet';
import {
  getEnabledPaymentMethods,
  getMerchantTaxRate,
  useMerchantPaymentSettings,
} from '@/hooks/useMerchantPaymentSettings';
import { calculateCommerce } from '@/lib/commerce-brain';
import { hasMalformedPrimaryBalance } from '@/lib/has-malformed-primary-balance';
import { isStoreCreditPurchaseCopy } from '@/lib/is-store-credit-purchase-copy';
import { isWalletPrimaryUnknown } from '@/lib/is-wallet-primary-unknown';
import {
  getKlumpDisabledReason,
  shouldHideKlumpPaymentMethod,
} from '@/lib/klump-checkout';
import type { WalletSelection } from '@/lib/wallet-payment-helpers';
import type { useCartStore } from '@/stores/cart-store';
import { useNativeSharedCartStore } from '@/stores/native-shared-cart-store';
import { computeCheckoutDisplayAndKlumpGateTotals } from './checkout-store-credit';
import { isEligibleForWalletFundedBankTransfer } from './is-eligible-for-wallet-funded-bank-transfer';
import { submitWalletTransferChecks } from './is-submit-wallet-transfer-held';
import { useOxygenCheckoutAvailability } from './use-oxygen-checkout-availability';
import { usePayForMeState } from './use-pay-for-me-state';
import { useProformaInvoiceState } from './use-proforma-invoice-state';
import { useRedvaultAvailability } from './use-redvault-availability';
import { useTransferModeAtSelection } from './use-transfer-mode-at-selection';

type CartItems = ReturnType<typeof useCartStore.getState>['items'];

interface UseCheckoutPaymentControllerParams {
  appliedDiscountCode?: string | null;
  assuranceFee: number;
  customerId?: string;
  customerPhone?: string | null;
  deliveryFee: number;
  isAuthenticated: boolean;
  items: CartItems;
  merchantId: string;
  merchantSlug: string;
  podEligible?: boolean;
  podLoading?: boolean;
  podReasonMessage?: string | null;
  step: CheckoutStep;
  subtotal: number;
  userId?: string;
}

export function useCheckoutPaymentController({
  appliedDiscountCode,
  assuranceFee,
  customerId,
  customerPhone,
  deliveryFee,
  isAuthenticated,
  items,
  merchantId,
  merchantSlug,
  podEligible = true,
  podLoading = false,
  podReasonMessage = null,
  step,
  subtotal,
  userId,
}: UseCheckoutPaymentControllerParams) {
  const { data: paymentSettings } = useMerchantPaymentSettings();
  const oxygenAvailability = useOxygenCheckoutAvailability(items);
  const rawMethods = getEnabledPaymentMethods(paymentSettings);
  const enabledPaymentMethods =
    podEligible && !podLoading
      ? rawMethods
      : rawMethods.filter((m) => m !== 'pay_on_delivery');
  const walletOrderAutoDebitEnabled = Boolean(
    paymentSettings?.paystack_enabled &&
      paymentSettings.wallet_paystack_dva_enabled &&
      paymentSettings.wallet_order_auto_debit_enabled
  );
  const redvaultAvailability = useRedvaultAvailability({
    assuranceFee,
    customerId,
    deliveryFee,
    isAuthenticated,
    items,
    merchantId,
    userId,
  });
  const sharedCartEnabled = useNativeSharedCartStore((state) => state.enabled);
  const redvaultAvailable = redvaultAvailability && !sharedCartEnabled;
  const availablePaymentMethods = buildAvailableCheckoutPaymentMethods({
    enabledPaymentMethods,
    oxygenVisible: oxygenAvailability.visible,
    redvaultAvailable,
    paystackSubaccountConfigured:
      paymentSettings?.paystack_subaccount_configured === true,
    payableAmount: Math.max(0, subtotal + deliveryFee + assuranceFee),
  });
  const [selectedPayment, setSelectedPaymentState] =
    useState<PaymentMethodType | null>(null);
  const [paymentTab, setPaymentTab] = useState<PaymentTab | null>(null);
  const proformaInvoice = useProformaInvoiceState();
  const payForMe = usePayForMeState();
  const [walletSelection, setWalletSelection] = useState<WalletSelection>();
  const [orderTotals, setOrderTotals] = useState<{
    total: number;
    taxAmount: number;
  } | null>(null);
  const savings = useCheckoutSavings({
    customerId,
    isAuthenticated,
    items,
    merchantId,
    merchantSlug,
  });
  const walletQuery = useWallet();
  const walletBalance = walletQuery.data?.wallet?.balance ?? 0;
  const piggyvestPossible = usePiggyvestPossible(merchantId);
  const verdictNow = usePiggyvestCapabilityNow(merchantId);
  const walletIsStoreCredit =
    verdictNow !== false && isStoreCreditPurchaseCopy(walletQuery.data?.wallet);

  const handleSelectPaymentTab = (tab: PaymentTab) => {
    setPaymentTab(tab);
    if (selectedPayment && getPaymentTabForMethod(selectedPayment) !== tab) {
      transferMode.clearSelection();
    }
  };
  const transferMode = useTransferModeAtSelection(setSelectedPaymentState);
  const handleSelectPaymentMethod = (method: PaymentMethodType) => {
    transferMode.capture(method, walletFundedBankTransferOptionEnabled);
    setSelectedPaymentState(method);
    setPaymentTab(getPaymentTabForMethod(method));
  };
  const resetPaymentSelection = () => {
    transferMode.clearSelection();
    setPaymentTab(null);
  };
  // Render-phase adjustment: every branch converges before commit.
  const currentTabMethods = availablePaymentMethods.filter(
    (method) => paymentTab && getPaymentTabForMethod(method) === paymentTab
  );
  if (
    selectedPayment &&
    selectedPayment !== 'uba_redvault' &&
    (!availablePaymentMethods.includes(selectedPayment) ||
      (selectedPayment === 'oxygen' && oxygenAvailability.disabledReason))
  ) {
    transferMode.clearSelection();
  } else if (selectedPayment === 'uba_redvault' && !redvaultAvailable) {
    transferMode.clearSelection();
  } else if (
    selectedPayment &&
    paymentTab !== getPaymentTabForMethod(selectedPayment)
  ) {
    setPaymentTab(getPaymentTabForMethod(selectedPayment));
  } else if (paymentTab && currentTabMethods.length === 0) {
    setPaymentTab(null);
  }

  useEffect(() => {
    const fetchTotals = async () => {
      try {
        const result = await calculateCommerce('calculate_order', {
          subtotal,
          shippingFee: deliveryFee,
          taxRate: getMerchantTaxRate(paymentSettings),
          assuranceFee,
        });
        setOrderTotals(result);
      } catch {
        // Totals fall back to local arithmetic below.
      }
    };
    fetchTotals();
  }, [subtotal, deliveryFee, paymentSettings, assuranceFee]);

  const taxAmount = orderTotals?.taxAmount ?? 0;
  const total =
    orderTotals?.total ?? subtotal + deliveryFee + assuranceFee + taxAmount;
  const liveSavingsSelectionForWalletFundedBankTransfer =
    savings.getLiveSavingsSelection({
      isStoreCreditCompatible: true,
      items,
      orderTotal: total,
    });
  const walletFundedBankTransferResidual = Math.max(
    total - (liveSavingsSelectionForWalletFundedBankTransfer?.amount ?? 0),
    0
  );
  const walletFundedBankTransferOptionEnabled =
    isEligibleForWalletFundedBankTransfer({
      customerId,
      customerPhone,
      isAuthenticated,
      residualAfterSavings: walletFundedBankTransferResidual,
      walletBalance,
      walletIsStoreCredit,
      walletOrderAutoDebitEnabled,
      // Unknown/positive verdict or unsettled wallet holds; ruled out = today.
      walletPrimaryUnknown:
        (verdictNow !== false &&
          isWalletPrimaryUnknown(walletQuery.data?.wallet)) ||
        verdictNow === null ||
        hasMalformedPrimaryBalance(walletQuery.data?.wallet) ||
        (verdictNow === true && !walletIsStoreCredit) ||
        (verdictNow !== false &&
          piggyvestPossible &&
          (!walletQuery.data?.wallet ||
            walletQuery.data.wallet.owner_unresolved === true ||
            walletQuery.isRefetching ||
            walletQuery.isError)),
    });
  const {
    liveSavingsSelectionForKlumpGate,
    liveWalletSelectionForKlumpGate,
    netPayableForKlumpGate,
    stepDisplayTotal,
  } = computeCheckoutDisplayAndKlumpGateTotals({
    appliedDiscountCode,
    assuranceFee,
    checkoutSavingsBalance: savings.checkoutSavingsBalance,
    deliveryFee,
    getLiveSavingsSelection: savings.getLiveSavingsSelection,
    items,
    paymentTab,
    savingsSelectionUse: savings.savingsSelection?.use === true,
    selectedPayment,
    step,
    subtotal,
    total,
    walletBalance,
    walletSelection,
  });

  return {
    availablePaymentMethods,
    displayTotal: stepDisplayTotal,
    handleSelectPaymentTab,
    hiddenPaymentMethods: shouldHideKlumpPaymentMethod(
      paymentSettings,
      netPayableForKlumpGate
    )
      ? (['klump'] satisfies PaymentMethodType[])
      : [],
    klumpDisabledReason: getKlumpDisabledReason(
      paymentSettings,
      netPayableForKlumpGate,
      liveWalletSelectionForKlumpGate,
      liveSavingsSelectionForKlumpGate
    ),
    oxygenDisabledReason: oxygenAvailability.disabledReason,
    orderTotals,
    paymentSettings,
    paymentTab,
    podReasonMessage:
      paymentSettings?.pay_on_delivery_enabled === true &&
      !podLoading &&
      !podEligible
        ? podReasonMessage
        : null,
    redvaultAvailable,
    resetPaymentSelection,
    savings,
    selectedPayment,
    ...proformaInvoice,
    ...payForMe,
    setSelectedPayment: handleSelectPaymentMethod,
    setWalletSelection,
    total,
    walletBalance,
    walletFundedBankTransferOptionEnabled: transferMode.effective(
      walletFundedBankTransferOptionEnabled
    ),
    // Unknown verdict (Ogabassey pilot only): show "Checking…", not a gap.
    walletFundedBankTransferChecking: verdictNow === null,
    // Live re-check at submit: verdict and wallet read now, not at render.
    ...submitWalletTransferChecks({
      getWalletVerdict: walletQuery.getWalletVerdict,
      merchantId,
      optionEnabled: walletFundedBankTransferOptionEnabled,
    }),
    walletIsStoreCredit,
    walletSelection,
  };
}

export type CheckoutPaymentController = ReturnType<
  typeof useCheckoutPaymentController
>;
