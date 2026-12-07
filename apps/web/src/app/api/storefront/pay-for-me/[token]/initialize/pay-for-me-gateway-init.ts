import { getPaystackChannelsForCustomer } from '@/app/api/payments/initialize/paystack-channels';
import { formatPhoneToE164 } from '@/lib/juicyway';
import {
  type Currency,
  calculatePlatformFee as calculateKorapayFee,
  initializePayment as initializeKorapayPayment,
} from '@/lib/korapay';
import {
  calculatePlatformFee as calculatePaystackFee,
  initializeTransaction as initializePaystackPayment,
  isPaystackConfigured,
} from '@/lib/paystack';
import type { PayForMeInitializeInput } from '@/schemas/pay-for-me';
import type {
  PayForMeGatewayResult,
  PayForMePaymentContext,
} from './pay-for-me-context';

export {
  buildPayForMeCallbackUrl,
  type PayForMeGatewayResult,
  type PayForMePaymentContext,
  type PayForMePendingCheckoutAttempt,
  type PayForMePendingJuicywaySession,
  parsePayerName,
  parsePaymentContext,
} from './pay-for-me-context';

export async function initializePayForMePaystack(params: {
  context: PayForMePaymentContext;
  input: PayForMeInitializeInput;
  callbackUrl: string;
  reference: string;
  onBeforeProviderCall?: (reservation: {
    reference: string;
    platformFee: number;
    merchantAmount: number;
  }) => Promise<void>;
}): Promise<PayForMeGatewayResult> {
  const { context, input, callbackUrl, reference, onBeforeProviderCall } =
    params;
  if (!isPaystackConfigured()) {
    throw new Error('Paystack is not configured');
  }
  if (!context.paystack_subaccount_code) {
    throw new Error('Paystack is not configured for this merchant');
  }

  const amountKobo = Math.round(context.outstanding_balance * 100);
  if (amountKobo < 100) {
    throw new Error('Amount is below the minimum Paystack charge');
  }
  const fees = calculatePaystackFee(amountKobo);
  const retainedShippingKobo = Math.max(0, context.retained_shipping_kobo);
  const transactionChargeKobo = fees.platformFee + retainedShippingKobo;
  if (transactionChargeKobo >= amountKobo) {
    throw new Error('Order amount cannot cover split fees');
  }
  const platformFee = fees.platformFee / 100;
  const merchantAmount = Math.max(
    0,
    (fees.merchantAmount - retainedShippingKobo) / 100
  );

  if (onBeforeProviderCall) {
    await onBeforeProviderCall({ reference, platformFee, merchantAmount });
  }

  const formattedPhone = formatPhoneToE164(input.payer_phone);
  const channels = getPaystackChannelsForCustomer(
    { billing_address: input.billing_address },
    formattedPhone
  );

  const paystackData = await initializePaystackPayment({
    email: input.payer_email,
    amount: amountKobo,
    phone: formattedPhone,
    reference,
    callback_url: callbackUrl,
    subaccount: context.paystack_subaccount_code,
    transaction_charge: transactionChargeKobo,
    bearer: 'account',
    channels,
    metadata: {
      merchant_id: context.merchant_id,
      order_id: context.order_id,
      pay_for_me: true,
      customer_name: input.payer_name,
      customer_phone: formattedPhone,
      gateway: 'paystack',
      platform_fee: platformFee,
      platform_fee_kobo: fees.platformFee,
      retained_shipping_kobo: retainedShippingKobo,
    },
  });

  return {
    authorization_url: paystackData.authorization_url,
    checkout_url: paystackData.authorization_url,
    reference,
    platformFee,
    merchantAmount,
  };
}

export async function initializePayForMeKorapay(params: {
  context: PayForMePaymentContext;
  input: PayForMeInitializeInput;
  callbackUrl: string;
  notificationUrl: string;
  reference: string;
  onBeforeProviderCall?: (reservation: {
    reference: string;
    platformFee: number;
    merchantAmount: number;
  }) => Promise<void>;
}): Promise<PayForMeGatewayResult> {
  const {
    context,
    input,
    callbackUrl,
    notificationUrl,
    reference,
    onBeforeProviderCall,
  } = params;
  const currency = context.currency as Currency;
  const fees = calculateKorapayFee(context.outstanding_balance, currency);

  if (onBeforeProviderCall) {
    await onBeforeProviderCall({
      reference,
      platformFee: fees.platformFee,
      merchantAmount: fees.merchantAmount,
    });
  }

  const korapayData = await initializeKorapayPayment({
    amount: context.outstanding_balance,
    currency,
    customer: { name: input.payer_name, email: input.payer_email },
    reference,
    narration: `Pay for Me payment to ${context.merchant_business_name}`,
    redirect_url: callbackUrl,
    notification_url: notificationUrl,
    merchant_bears_cost: true,
    metadata: {
      merchant_id: context.merchant_id,
      order_id: context.order_id,
      pay_for_me: true,
      platform_fee: fees.platformFee,
      merchant_amount: fees.merchantAmount,
    },
  });

  const checkoutUrl = korapayData.authorization_url || korapayData.checkout_url;
  if (!checkoutUrl) {
    throw new Error('Korapay checkout URL missing from initialization');
  }

  return {
    authorization_url: checkoutUrl,
    checkout_url: checkoutUrl,
    reference,
    platformFee: fees.platformFee,
    merchantAmount: fees.merchantAmount,
  };
}
