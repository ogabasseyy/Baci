import type { PaymentMethodType } from '@/components/checkout/PaymentMethodSelector';
import {
  blockIfOpenOxygenOrderConflict,
  type OpenOxygenConflictPrompt,
} from './checkout-oxygen-conflict';
import { isBnplPayment } from './is-bnpl-payment';

export async function resolvePaymentMethodAndGuardOxygen({
  expectedUserId,
  isVoucherOnlyCart,
  liveSavingsSelection,
  liveWalletSelection,
  merchantId,
  promptOpenOxygenChoice,
  selectedPayment,
  snapshotTotal,
}: {
  expectedUserId?: string;
  isVoucherOnlyCart: boolean;
  liveSavingsSelection?: { amount: number };
  liveWalletSelection?: { amount: number };
  merchantId: string;
  promptOpenOxygenChoice?: OpenOxygenConflictPrompt;
  selectedPayment: PaymentMethodType;
  snapshotTotal: number;
}): Promise<{
  isBNPL: boolean;
  isZeroBalanceOrder: boolean;
  paymentMethodForOrder: PaymentMethodType | 'card';
} | null> {
  const creditCoverage =
    (liveWalletSelection?.amount ?? 0) + (liveSavingsSelection?.amount ?? 0);
  const isZeroBalanceOrder =
    isVoucherOnlyCart || snapshotTotal - creditCoverage <= 0;
  const isBNPL = isBnplPayment(selectedPayment);
  const paymentMethodForOrder: PaymentMethodType | 'card' =
    isVoucherOnlyCart ||
    (isZeroBalanceOrder && (selectedPayment === 'oxygen' || isBNPL))
      ? 'card'
      : selectedPayment;
  if (
    paymentMethodForOrder === 'oxygen' &&
    (await blockIfOpenOxygenOrderConflict({
      merchantId,
      expectedUserId,
      ...(promptOpenOxygenChoice
        ? { promptChoice: promptOpenOxygenChoice }
        : {}),
    }))
  ) {
    return null;
  }
  return { isBNPL, isZeroBalanceOrder, paymentMethodForOrder };
}
