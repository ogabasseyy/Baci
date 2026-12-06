import { resolveJuicywaySessionAmount } from '@/app/api/payments/initialize/resolve-juicyway-session-amount';
import {
  capturePaymentWithCrypto,
  extractCryptoAddress,
  formatPhoneToE164,
  getChainConfirmationTime,
  getPaymentSession,
  initializePayment as initializeJuicywayPayment,
  JUICYWAY_CHAIN_SUPPORT,
  type JuicywayCryptoChain,
  type JuicywayStablecoin,
} from '@/lib/juicyway';
import { calculatePlatformFee as calculateKorapayFee } from '@/lib/korapay';
import type { PayForMeInitializeInput } from '@/schemas/pay-for-me';
import {
  type PayForMeGatewayResult,
  type PayForMePaymentContext,
  parsePayerName,
} from './pay-for-me-gateway-init';

export async function initializePayForMeJuicyway(params: {
  context: PayForMePaymentContext;
  input: PayForMeInitializeInput;
  callbackUrl: string;
  reference: string;
  clientIp: string;
}): Promise<PayForMeGatewayResult> {
  const { context, input, callbackUrl, reference, clientIp } = params;
  if (!process.env.JUICYWAY_SECRET_KEY) {
    throw new Error('Crypto payments are not configured');
  }

  const cryptoChain = (input.crypto_chain ?? 'TRX') as JuicywayCryptoChain;
  const cryptoCurrency = (input.crypto_currency ??
    'USDT') as JuicywayStablecoin;
  const supportedChains = JUICYWAY_CHAIN_SUPPORT[cryptoCurrency];
  if (!supportedChains.includes(cryptoChain)) {
    throw new Error(`${cryptoCurrency} is not supported on ${cryptoChain}`);
  }

  const amountMinor = Math.round(context.outstanding_balance * 100);
  const fees = calculateKorapayFee(context.outstanding_balance);
  const { firstName, lastName } = parsePayerName(input.payer_name);
  const { sessionAmount, conversionRate } = await resolveJuicywaySessionAmount({
    isCryptoPayment: true,
    amountInMinor: amountMinor,
    cryptoCurrency,
  });

  const session = await initializeJuicywayPayment({
    amount: sessionAmount,
    currency: cryptoCurrency,
    customer: {
      first_name: firstName,
      last_name: lastName,
      email: input.payer_email,
      phone_number: formatPhoneToE164(input.payer_phone),
      billing_address: {
        line1: input.billing_address?.line1 || 'Lagos, Nigeria',
        city: input.billing_address?.city || 'Lagos',
        country: input.billing_address?.country || 'NG',
        zip_code: input.billing_address?.zip_code || '100001',
      },
      ip_address: clientIp,
    },
    description:
      `Crypto Pay for Me payment to ${context.merchant_business_name}`.slice(
        0,
        200
      ),
    reference,
    payment_method: { type: 'crypto_address' },
    order: {
      identifier: context.order_id,
      items:
        context.items.length > 0
          ? context.items
          : [{ name: 'Order Payment', type: 'digital' }],
    },
    redirect_url: callbackUrl,
    direction: 'incoming',
    metadata: {
      merchant_id: context.merchant_id,
      order_id: context.order_id,
      pay_for_me: true,
      platform_fee: fees.platformFee,
      merchant_amount: fees.merchantAmount,
      payment_type: 'crypto',
      original_ngn_amount: amountMinor,
    },
  });

  if (!session.id) {
    throw new Error('No Juicyway session ID returned');
  }

  const capture = await capturePaymentWithCrypto(
    session.id,
    cryptoChain,
    cryptoCurrency
  );
  if (!capture.success) {
    throw new Error(capture.error || 'Failed to initiate crypto capture');
  }

  let payment = capture.data.payment;
  let extracted = extractCryptoAddress(payment?.payment_method);
  if (!extracted) {
    for (let attempt = 0; attempt < 3; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const polled = await getPaymentSession(session.id);
      if (polled.success) {
        payment = polled.data.payment;
        extracted = extractCryptoAddress(payment?.payment_method);
        if (extracted) break;
      }
    }
  }

  const expectedAmount =
    typeof payment?.amount === 'number' && payment.amount > 0
      ? payment.amount
      : sessionAmount;
  const expectedCurrency =
    typeof payment?.currency === 'string' && payment.currency.trim()
      ? payment.currency.trim().toUpperCase()
      : cryptoCurrency;
  const chain = (extracted?.chain ?? cryptoChain) as JuicywayCryptoChain;

  return {
    authorization_url: '',
    reference,
    platformFee: fees.platformFee,
    merchantAmount: fees.merchantAmount,
    sessionId: session.id,
    ...(extracted ? {} : { crypto_address_pending: true }),
    crypto_payment: {
      address: extracted?.address ?? '',
      chain,
      currency: cryptoCurrency,
      amount: amountMinor,
      crypto_amount: (expectedAmount / 100).toFixed(2),
      expected_session_amount: expectedAmount,
      expected_session_currency: expectedCurrency,
      conversion_rate: conversionRate,
      confirmation_time: getChainConfirmationTime(chain),
      qrcode: extracted?.qrcode,
      payment_id: payment?.id,
    },
  };
}
