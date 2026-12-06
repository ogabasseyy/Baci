import type { UseCheckoutSubmitParams } from './use-checkout-submit.types';
import { walletFundedTransferSubmitParams } from './wallet-funded-transfer-submit-params';

type CheckoutControllerSubmitParams = Pick<
  UseCheckoutSubmitParams,
  | 'billingCompanyName'
  | 'invoiceDueDays'
  | 'isWalletFundedBankTransferHeld'
  | 'payForMeDetails'
  | 'walletFundedBankTransferOptionEnabled'
  | 'walletTransferFallbackReason'
>;

export function checkoutControllerSubmitParams(
  controller: CheckoutControllerSubmitParams
): CheckoutControllerSubmitParams {
  return {
    ...walletFundedTransferSubmitParams(controller),
    billingCompanyName: controller.billingCompanyName,
    invoiceDueDays: controller.invoiceDueDays,
    payForMeDetails: controller.payForMeDetails,
  };
}
