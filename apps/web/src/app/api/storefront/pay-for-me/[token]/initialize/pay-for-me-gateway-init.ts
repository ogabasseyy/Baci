import { isReservedPlatformStorefrontHost } from '@baci/shared/lib';
import type { NextRequest } from 'next/server';
import { getPaystackChannelsForCustomer } from '@/app/api/payments/initialize/paystack-channels';
import {
  formatPhoneToE164,
  type JuicywayCryptoChain,
  type JuicywayStablecoin,
} from '@/lib/juicyway';
import {
  type Currency,
  calculatePlatformFee as calculateKorapayFee,
  initializePayment as initializeKorapayPayment,
} from '@/lib/korapay';
import {
  type PayForMePendingCrypto,
  parsePendingCryptoPayment,
} from '@/lib/payments/pay-for-me-request';
import {
  calculatePlatformFee as calculatePaystackFee,
  initializeTransaction as initializePaystackPayment,
  isPaystackConfigured,
} from '@/lib/paystack';
import type { PayForMeInitializeInput } from '@/schemas/pay-for-me';

export interface PayForMePendingCheckoutAttempt {
  gateway: 'paystack' | 'korapay';
  reference: string;
  authorization_url: string | null;
  created_at: string | null;
}

export interface PayForMePendingJuicywaySession {
  reference: string;
  session_id: string;
  chain: JuicywayCryptoChain;
  currency: JuicywayStablecoin;
  expected_session_amount: number | null;
  expected_session_currency: string;
  conversion_rate?: number;
  platform_fee: number;
  merchant_amount: number;
}

export interface PayForMePaymentContext {
  order_id: string;
  order_number: string;
  merchant_id: string;
  merchant_slug: string;
  merchant_business_name: string;
  paystack_subaccount_code: string | null;
  currency: string;
  outstanding_balance: number;
  retained_shipping_kobo: number;
  payment_status: string;
  shipping_status: string | null;
  payment_method: string | null;
  is_expired: boolean;
  is_cancelled: boolean;
  oxygen_claimed: boolean;
  has_gateway_attempt?: boolean;
  paystack_enabled: boolean;
  korapay_enabled: boolean;
  wallet_paystack_dva_enabled: boolean;
  juicyway_enabled: boolean;
  preferred_local_gateway: string;
  preferred_international_gateway: string;
  existing_dva: {
    account_number: string;
    bank_name: string | null;
    account_name: string | null;
    expires_at: string | null;
  } | null;
  pending_crypto_payment?: PayForMePendingCrypto | null;
  pending_checkout_attempt?: PayForMePendingCheckoutAttempt | null;
  pending_juicyway_session?: PayForMePendingJuicywaySession | null;
  items: Array<{ name: string; type: 'physical' | 'digital' }>;
}

export interface PayForMeGatewayResult {
  authorization_url: string;
  checkout_url?: string;
  reference: string;
  platformFee: number;
  merchantAmount: number;
  sessionId?: string;
  crypto_payment?: {
    address: string;
    chain: JuicywayCryptoChain;
    currency: JuicywayStablecoin;
    amount: number;
    crypto_amount: string;
    expected_session_amount: number;
    expected_session_currency: string;
    conversion_rate?: number;
    confirmation_time: string;
    qrcode?: string;
    payment_id?: string;
  };
  crypto_address_pending?: boolean;
}

export function parsePayerName(fullName: string): {
  firstName: string;
  lastName: string;
} {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0] || 'Customer',
    lastName: parts.slice(1).join(' ') || 'Payer',
  };
}

function parsePendingCheckoutAttempt(
  raw: unknown
): PayForMePendingCheckoutAttempt | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const gw =
    typeof r.gateway === 'string' ? r.gateway.trim().toLowerCase() : '';
  const ref = typeof r.reference === 'string' ? r.reference.trim() : '';
  const url =
    typeof r.authorization_url === 'string' ? r.authorization_url.trim() : '';
  if ((gw !== 'paystack' && gw !== 'korapay') || !ref) {
    return null;
  }
  return {
    gateway: gw,
    reference: ref,
    authorization_url: /^https:\/\//i.test(url) ? url : null,
    created_at: typeof r.created_at === 'string' ? r.created_at : null,
  };
}

function parsePendingJuicywaySession(
  raw: unknown
): PayForMePendingJuicywaySession | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const ref = typeof r.reference === 'string' ? r.reference.trim() : '';
  const sessionId = typeof r.session_id === 'string' ? r.session_id.trim() : '';
  if (!ref || !sessionId) return null;
  const chainRaw =
    typeof r.chain === 'string' ? r.chain.trim().toUpperCase() : 'TRX';
  const currencyRaw =
    typeof r.currency === 'string' ? r.currency.trim().toUpperCase() : 'USDT';
  const expectedAmount = Number(r.expected_session_amount);
  const convRate = Number(r.conversion_rate);
  return {
    reference: ref,
    session_id: sessionId,
    chain: (['TRX', 'ETH', 'MATIC', 'AVAXC'].includes(chainRaw)
      ? chainRaw
      : 'TRX') as JuicywayCryptoChain,
    currency: (currencyRaw === 'USDC' ? 'USDC' : 'USDT') as JuicywayStablecoin,
    expected_session_amount:
      Number.isFinite(expectedAmount) && expectedAmount > 0
        ? Math.round(expectedAmount)
        : null,
    expected_session_currency:
      typeof r.expected_session_currency === 'string' &&
      r.expected_session_currency.trim()
        ? r.expected_session_currency.trim().toUpperCase()
        : currencyRaw === 'USDC'
          ? 'USDC'
          : 'USDT',
    ...(Number.isFinite(convRate) && convRate > 0
      ? { conversion_rate: convRate }
      : {}),
    platform_fee: Math.max(0, Number(r.platform_fee ?? 0)),
    merchant_amount: Math.max(0, Number(r.merchant_amount ?? 0)),
  };
}

export function parsePaymentContext(
  raw: unknown
): PayForMePaymentContext | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.order_id !== 'string' || typeof r.merchant_id !== 'string') {
    return null;
  }
  const existingDva =
    r.existing_dva && typeof r.existing_dva === 'object'
      ? (r.existing_dva as PayForMePaymentContext['existing_dva'])
      : null;
  const pendingCrypto = parsePendingCryptoPayment(r.pending_crypto_payment);
  const pendingCheckoutAttempt = parsePendingCheckoutAttempt(
    r.pending_checkout_attempt
  );
  const pendingJuicywaySession = parsePendingJuicywaySession(
    r.pending_juicyway_session
  );
  return {
    order_id: r.order_id,
    order_number: String(r.order_number ?? ''),
    merchant_id: r.merchant_id,
    merchant_slug: String(r.merchant_slug ?? ''),
    merchant_business_name: String(r.merchant_business_name ?? ''),
    paystack_subaccount_code:
      typeof r.paystack_subaccount_code === 'string'
        ? r.paystack_subaccount_code
        : null,
    currency:
      typeof r.currency === 'string' && r.currency.trim()
        ? r.currency.trim().toUpperCase()
        : 'NGN',
    outstanding_balance: Math.max(0, Number(r.outstanding_balance ?? 0)),
    retained_shipping_kobo: Math.max(
      0,
      Math.trunc(Number(r.retained_shipping_kobo ?? 0))
    ),
    payment_status: String(r.payment_status ?? 'unpaid'),
    shipping_status:
      typeof r.shipping_status === 'string' ? r.shipping_status : null,
    payment_method:
      typeof r.payment_method === 'string' ? r.payment_method : null,
    is_expired: r.is_expired === true,
    is_cancelled: r.is_cancelled === true,
    oxygen_claimed: r.oxygen_claimed === true,
    has_gateway_attempt: r.has_gateway_attempt === true,
    paystack_enabled: r.paystack_enabled === true,
    korapay_enabled: r.korapay_enabled === true,
    wallet_paystack_dva_enabled: r.wallet_paystack_dva_enabled === true,
    juicyway_enabled: r.juicyway_enabled === true,
    preferred_local_gateway: String(r.preferred_local_gateway ?? 'paystack'),
    preferred_international_gateway: String(
      r.preferred_international_gateway ?? 'korapay'
    ),
    existing_dva: existingDva?.account_number ? existingDva : null,
    pending_crypto_payment: pendingCrypto,
    pending_checkout_attempt: pendingCheckoutAttempt,
    pending_juicyway_session: pendingJuicywaySession,
    items: Array.isArray(r.items)
      ? (r.items as Array<{ name: string; type: 'physical' | 'digital' }>)
      : [],
  };
}

export function buildPayForMeCallbackUrl(
  request: NextRequest,
  merchantSlug: string,
  token: string,
  reference: string,
  gateway: string
): string {
  const rootDomain = (process.env.NEXT_PUBLIC_ROOT_DOMAIN || 'usebaci.com')
    .trim()
    .toLowerCase();
  const headerHost =
    request.headers.get('host')?.split(',')[0]?.trim() || request.nextUrl.host;
  const headerProto =
    request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
    (process.env.NODE_ENV === 'production' ? 'https' : 'http');
  const hostname = headerHost.split(':')[0].toLowerCase();
  const isSlugHost =
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.vercel.app') ||
    hostname === rootDomain ||
    hostname === `www.${rootDomain}`;
  const isNonStorefrontPlatformHost =
    !isSlugHost &&
    isReservedPlatformStorefrontHost(hostname, rootDomain) &&
    hostname !== `${merchantSlug.toLowerCase()}.${rootDomain}`;
  const origin = isNonStorefrontPlatformHost
    ? `https://${merchantSlug}.${rootDomain}`
    : `${headerProto}://${headerHost}`;
  const prefix = isSlugHost ? `/${encodeURIComponent(merchantSlug)}` : '';
  const query = new URLSearchParams({ reference, gateway });
  return `${origin}${prefix}/pay-for-me/${encodeURIComponent(token)}?${query.toString()}`;
}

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
