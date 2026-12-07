import { resolveJuicywaySessionAmount } from '@/app/api/payments/initialize/resolve-juicyway-session-amount';
import {
  capturePaymentWithCrypto,
  extractCryptoAddress,
  formatPhoneToE164,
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
} from './pay-for-me-context';
import {
  buildJuicywayGatewayResult,
  PayForMeCryptoAddressPendingError,
  PayForMeCryptoSessionFailedError,
  resolveTerminalJuicywayStatus,
} from './pay-for-me-juicyway-helpers';

export {
  PayForMeCryptoAddressPendingError,
  PayForMeCryptoSessionFailedError,
  resolvePublicClientIp,
} from './pay-for-me-juicyway-helpers';

export async function initializePayForMeJuicyway(params: {
  context: PayForMePaymentContext;
  input: PayForMeInitializeInput;
  callbackUrl: string;
  reference: string;
  clientIp: string | null;
  pollDelayMs?: number;
  onSessionCaptured?: (pending: PayForMeGatewayResult) => Promise<void>;
}): Promise<PayForMeGatewayResult> {
  const {
    context,
    input,
    callbackUrl,
    reference,
    clientIp,
    pollDelayMs = 1500,
    onSessionCaptured,
  } = params;
  if (!process.env.JUICYWAY_SECRET_KEY) {
    throw new Error('Crypto payments are not configured');
  }

  const amountMinor = Math.round(context.outstanding_balance * 100);
  const existingSession = context.pending_juicyway_session ?? null;

  let activeReference = reference;
  let sessionId: string;
  let cryptoChain: JuicywayCryptoChain;
  let cryptoCurrency: JuicywayStablecoin;
  let sessionAmount: number;
  let conversionRate: number | undefined;
  let platformFee: number;
  let merchantAmount: number;
  let payment:
    | {
        id?: string;
        status?: string;
        amount?: number;
        currency?: string;
        payment_method?: Parameters<typeof extractCryptoAddress>[0];
      }
    | undefined;
  let extracted: ReturnType<typeof extractCryptoAddress> = null;

  if (existingSession) {
    activeReference = existingSession.reference;
    sessionId = existingSession.session_id;
    cryptoChain = existingSession.chain;
    cryptoCurrency = existingSession.currency;
    sessionAmount = existingSession.expected_session_amount ?? amountMinor;
    conversionRate = existingSession.conversion_rate;
    platformFee = existingSession.platform_fee;
    merchantAmount = existingSession.merchant_amount;

    const immediate = await getPaymentSession(sessionId);
    if (immediate.success) {
      payment = immediate.data.payment;
      extracted = extractCryptoAddress(payment?.payment_method);
      if (!extracted?.address) {
        const terminal = resolveTerminalJuicywayStatus(
          payment?.status ?? immediate.data.status
        );
        if (terminal) {
          throw new PayForMeCryptoSessionFailedError(activeReference, terminal);
        }
        if (!payment) {
          const resumedCapture = await capturePaymentWithCrypto(
            sessionId,
            cryptoChain,
            cryptoCurrency
          );
          if (!resumedCapture.success) {
            throw new Error(
              resumedCapture.error || 'Failed to initiate crypto capture'
            );
          }
          payment = resumedCapture.data.payment;
          extracted = extractCryptoAddress(payment?.payment_method);
        }
      }
    }
  } else {
    cryptoChain = (input.crypto_chain ?? 'TRX') as JuicywayCryptoChain;
    cryptoCurrency = (input.crypto_currency ?? 'USDT') as JuicywayStablecoin;
    const supportedChains = JUICYWAY_CHAIN_SUPPORT[cryptoCurrency];
    if (!supportedChains.includes(cryptoChain)) {
      throw new Error(`${cryptoCurrency} is not supported on ${cryptoChain}`);
    }

    const fees = calculateKorapayFee(context.outstanding_balance);
    platformFee = fees.platformFee;
    merchantAmount = fees.merchantAmount;
    const { firstName, lastName } = parsePayerName(input.payer_name);
    const resolved = await resolveJuicywaySessionAmount({
      isCryptoPayment: true,
      amountInMinor: amountMinor,
      cryptoCurrency,
    });
    sessionAmount = resolved.sessionAmount;
    conversionRate = resolved.conversionRate;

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
        ...(clientIp ? { ip_address: clientIp } : {}),
      },
      description:
        `Crypto Pay for Me payment to ${context.merchant_business_name}`.slice(
          0,
          200
        ),
      reference: activeReference,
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
        platform_fee: platformFee,
        merchant_amount: merchantAmount,
        payment_type: 'crypto',
        original_ngn_amount: amountMinor,
      },
    });

    if (!session.id) {
      throw new Error('No Juicyway session ID returned');
    }
    sessionId = session.id;

    // Persist the created session BEFORE crypto capture so a lost capture
    // response still leaves a resumable transaction tied to this sessionId.
    if (onSessionCaptured) {
      await onSessionCaptured(
        buildJuicywayGatewayResult({
          reference: activeReference,
          platformFee,
          merchantAmount,
          sessionId,
          address: '',
          chain: cryptoChain,
          cryptoCurrency,
          amountMinor,
          expectedAmount: sessionAmount,
          expectedCurrency: cryptoCurrency,
          conversionRate,
          addressPending: true,
        })
      );
    }

    const capture = await capturePaymentWithCrypto(
      sessionId,
      cryptoChain,
      cryptoCurrency
    );
    if (!capture.success) {
      throw new Error(capture.error || 'Failed to initiate crypto capture');
    }

    payment = capture.data.payment;
    extracted = extractCryptoAddress(payment?.payment_method);

    // Persist captured payment details immediately regardless of whether the
    // address is already present or still pending polling.
    if (onSessionCaptured) {
      const capturedAmount =
        typeof payment?.amount === 'number' && payment.amount > 0
          ? payment.amount
          : sessionAmount;
      const capturedCurrency =
        typeof payment?.currency === 'string' && payment.currency.trim()
          ? payment.currency.trim().toUpperCase()
          : cryptoCurrency;
      const capturedChain = (extracted?.chain ??
        cryptoChain) as JuicywayCryptoChain;
      await onSessionCaptured(
        buildJuicywayGatewayResult({
          reference: activeReference,
          platformFee,
          merchantAmount,
          sessionId,
          address: extracted?.address ?? '',
          chain: capturedChain,
          cryptoCurrency,
          amountMinor,
          expectedAmount: capturedAmount,
          expectedCurrency: capturedCurrency,
          conversionRate,
          qrcode: extracted?.qrcode,
          paymentId: payment?.id,
          addressPending: !extracted?.address,
        })
      );
    }
  }

  if (!extracted?.address) {
    const maxPolls = existingSession ? 4 : 5;
    for (let attempt = 0; attempt < maxPolls; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, pollDelayMs));
      const polled = await getPaymentSession(sessionId);
      if (polled.success) {
        payment = polled.data.payment;
        extracted = extractCryptoAddress(payment?.payment_method);
        if (extracted?.address) break;
        const terminal = resolveTerminalJuicywayStatus(
          payment?.status ?? polled.data.status
        );
        if (terminal) {
          throw new PayForMeCryptoSessionFailedError(activeReference, terminal);
        }
      }
    }
  }

  if (!extracted?.address) {
    throw new PayForMeCryptoAddressPendingError();
  }

  const expectedAmount =
    typeof payment?.amount === 'number' && payment.amount > 0
      ? payment.amount
      : sessionAmount;
  const expectedCurrency =
    typeof payment?.currency === 'string' && payment.currency.trim()
      ? payment.currency.trim().toUpperCase()
      : cryptoCurrency;
  const chain = (extracted.chain ?? cryptoChain) as JuicywayCryptoChain;

  return buildJuicywayGatewayResult({
    reference: activeReference,
    platformFee,
    merchantAmount,
    sessionId,
    address: extracted.address,
    chain,
    cryptoCurrency,
    amountMinor,
    expectedAmount,
    expectedCurrency,
    conversionRate,
    qrcode: extracted.qrcode,
    paymentId: payment?.id,
  });
}
