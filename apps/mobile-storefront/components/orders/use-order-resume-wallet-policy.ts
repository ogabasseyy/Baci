import { isEligibleForWalletFundedBankTransfer } from '@/components/checkout/is-eligible-for-wallet-funded-bank-transfer';
import { submitWalletTransferChecks } from '@/components/checkout/is-submit-wallet-transfer-held';
import type { WalletTransferFallback } from '@/components/checkout/wallet-transfer-fallback';
import { usePiggyvestCapabilityNow } from '@/hooks/use-piggyvest-capability-now';
import { usePiggyvestPossible } from '@/hooks/use-piggyvest-possible';
import { useWallet } from '@/hooks/use-wallet';
import type { PaymentSettings } from '@/hooks/useMerchantPaymentSettings';
import { CONFIG } from '@/lib/config';
import { hasMalformedPrimaryBalance } from '@/lib/has-malformed-primary-balance';
import { isStoreCreditPurchaseCopy } from '@/lib/is-store-credit-purchase-copy';
import { isWalletPrimaryUnknown } from '@/lib/is-wallet-primary-unknown';
import { useAuthStore } from '@/stores/auth-store';

export interface WalletTransferHoldDecision {
  held: boolean;
  walletTransferFallback?: WalletTransferFallback;
}

export type EvaluateWalletTransferHold = (params: {
  customerPhone?: string | null;
  payableAmount: number;
}) => WalletTransferHoldDecision;

/**
 * Mirrors checkout's PiggyVest / wallet-funded bank transfer eligibility and
 * live hold checks so resuming a bank-transfer order never bypasses a
 * PiggyVest hold or unconfirmed wallet capability.
 */
export function useOrderResumeWalletPolicy(
  paymentSettings: PaymentSettings | null | undefined,
  orderMerchantId?: string | null
): EvaluateWalletTransferHold {
  const user = useAuthStore((state) => state.user);
  const customer = useAuthStore((state) => state.customer);
  const authMerchantId = useAuthStore((state) => state.merchantId);
  const walletQuery = useWallet();

  const merchantId =
    orderMerchantId?.trim() || authMerchantId?.trim() || CONFIG.MERCHANT_ID;
  const walletBalance = walletQuery.data?.wallet?.balance ?? 0;
  const piggyvestPossible = usePiggyvestPossible(merchantId);
  const verdictNow = usePiggyvestCapabilityNow(merchantId);
  const walletIsStoreCredit =
    verdictNow !== false && isStoreCreditPurchaseCopy(walletQuery.data?.wallet);
  const walletOrderAutoDebitEnabled = Boolean(
    paymentSettings?.paystack_enabled &&
      paymentSettings.wallet_paystack_dva_enabled &&
      paymentSettings.wallet_order_auto_debit_enabled
  );

  const walletPrimaryUnknown =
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
        walletQuery.isError));

  return ({ customerPhone, payableAmount }) => {
    const optionEnabled = isEligibleForWalletFundedBankTransfer({
      customerId: customer?.id,
      customerPhone,
      isAuthenticated: Boolean(user?.id && customer?.id),
      residualAfterSavings: payableAmount,
      walletBalance,
      walletIsStoreCredit,
      walletOrderAutoDebitEnabled,
      walletPrimaryUnknown,
    });
    const checks = submitWalletTransferChecks({
      getWalletVerdict: walletQuery.getWalletVerdict,
      merchantId,
      optionEnabled,
    });
    const held = checks.isWalletFundedBankTransferHeld();
    if (!held) {
      return { held: false };
    }
    const shouldShowFallbackNotice =
      walletOrderAutoDebitEnabled &&
      Boolean(customer?.id) &&
      Boolean(customerPhone?.trim()) &&
      payableAmount > 0 &&
      walletBalance < payableAmount;
    return {
      held: true,
      ...(shouldShowFallbackNotice
        ? { walletTransferFallback: checks.walletTransferFallbackReason() }
        : {}),
    };
  };
}
