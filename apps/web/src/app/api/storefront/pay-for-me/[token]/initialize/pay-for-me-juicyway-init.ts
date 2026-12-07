import type { NextRequest } from 'next/server';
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

const PUBLIC_IPV4_REGEX =
  /^(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)$/;

function isPrivateOrReservedIpv4(ip: string): boolean {
  const octets = ip.split('.').map(Number);
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n))) {
    return true;
  }
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function resolvePublicClientIp(request: NextRequest): string | null {
  const candidates = [
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim(),
    request.headers.get('x-real-ip')?.trim(),
  ];
  for (const ip of candidates) {
    if (ip && PUBLIC_IPV4_REGEX.test(ip) && !isPrivateOrReservedIpv4(ip)) {
      return ip;
    }
  }
  return null;
}

export class PayForMeCryptoAddressPendingError extends Error {
  constructor() {
    super(
      'Crypto wallet address is taking longer than expected. Please try again or choose another payment method.'
    );
    this.name = 'PayForMeCryptoAddressPendingError';
  }
}

export class PayForMeCryptoSessionFailedError extends Error {
  readonly reference: string;
  readonly terminalStatus: 'failed' | 'abandoned' | 'reversed';

  constructor(
    reference: string,
    terminalStatus: 'failed' | 'abandoned' | 'reversed' = 'failed'
  ) {
    super(
      'That crypto payment session expired or failed. Please try again or choose another payment method.'
    );
    this.name = 'PayForMeCryptoSessionFailedError';
    this.reference = reference;
    this.terminalStatus = terminalStatus;
  }
}

const TERMINAL_JUICYWAY_STATUSES = new Set([
  'failed',
  'cancelled',
  'canceled',
  'expired',
  'reversed',
]);

function resolveTerminalJuicywayStatus(
  status: string | undefined
): 'failed' | 'reversed' | null {
  if (typeof status !== 'string') return null;
  const normalized = status.trim().toLowerCase();
  if (!TERMINAL_JUICYWAY_STATUSES.has(normalized)) return null;
  return normalized === 'reversed' ? 'reversed' : 'failed';
}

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

    // Poll immediately on retry in case Juicyway already assigned the address,
    // terminated the session, or crashed before crypto capture landed.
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
      await onSessionCaptured({
        authorization_url: '',
        reference: activeReference,
        platformFee,
        merchantAmount,
        sessionId,
        crypto_address_pending: true,
        crypto_payment: {
          address: '',
          chain: cryptoChain,
          currency: cryptoCurrency,
          amount: amountMinor,
          crypto_amount: (sessionAmount / 100).toFixed(2),
          expected_session_amount: sessionAmount,
          expected_session_currency: cryptoCurrency,
          conversion_rate: conversionRate,
          confirmation_time: getChainConfirmationTime(cryptoChain),
        },
      });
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
      await onSessionCaptured({
        authorization_url: '',
        reference: activeReference,
        platformFee,
        merchantAmount,
        sessionId,
        ...(extracted?.address ? {} : { crypto_address_pending: true }),
        crypto_payment: {
          address: extracted?.address ?? '',
          chain: capturedChain,
          currency: cryptoCurrency,
          amount: amountMinor,
          crypto_amount: (capturedAmount / 100).toFixed(2),
          expected_session_amount: capturedAmount,
          expected_session_currency: capturedCurrency,
          conversion_rate: conversionRate,
          confirmation_time: getChainConfirmationTime(capturedChain),
          ...(extracted?.qrcode ? { qrcode: extracted.qrcode } : {}),
          payment_id: payment?.id,
        },
      });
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

  return {
    authorization_url: '',
    reference: activeReference,
    platformFee,
    merchantAmount,
    sessionId,
    crypto_payment: {
      address: extracted.address,
      chain,
      currency: cryptoCurrency,
      amount: amountMinor,
      crypto_amount: (expectedAmount / 100).toFixed(2),
      expected_session_amount: expectedAmount,
      expected_session_currency: expectedCurrency,
      conversion_rate: conversionRate,
      confirmation_time: getChainConfirmationTime(chain),
      qrcode: extracted.qrcode,
      payment_id: payment?.id,
    },
  };
}
