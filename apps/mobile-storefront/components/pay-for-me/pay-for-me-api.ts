import {
  TRACK_ORDER_API_BASE_URL,
  TRACK_ORDER_MERCHANT_SLUG,
} from '@/components/track-order/track-order.config';

export interface MobilePayForMeVirtualAccount {
  bank_name: string | null;
  account_number: string;
  account_name: string | null;
  expires_at?: string | null;
}

export interface MobilePayForMePendingCrypto {
  address: string;
  chain: string;
  currency: string;
  crypto_amount: string;
  confirmation_time?: string;
  reference?: string;
}

export interface MobilePayForMeRequest {
  token: string;
  order_number: string;
  requester_display_name: string;
  payer_name: string | null;
  note: string | null;
  currency: string;
  subtotal: number;
  shipping_fee: number;
  tax_amount: number;
  discount_amount: number;
  total: number;
  amount_paid: number;
  outstanding_balance: number;
  retained_shipping_kobo: number;
  payment_status: string;
  payment_method?: string | null;
  order_status: string;
  is_paid: boolean;
  is_cancelled: boolean;
  is_expired: boolean;
  expires_at: string;
  oxygen_claimed: boolean;
  oxygen_claimed_by_me: boolean;
  has_gateway_attempt: boolean;
  has_local_credit: boolean;
  virtual_account: MobilePayForMeVirtualAccount | null;
  pending_crypto_payment?: MobilePayForMePendingCrypto | null;
  has_pending_juicyway_session?: boolean;
  items: Array<{
    id: string;
    name: string;
    quantity: number;
    price: number;
    image_url: string | null;
    variant_name: string | null;
  }>;
  merchant: {
    slug: string;
    business_name: string;
    logo_url: string | null;
    country: string | null;
  };
  capabilities: {
    paystack_enabled: boolean;
    paystack_subaccount_configured: boolean;
    wallet_paystack_dva_enabled: boolean;
    korapay_enabled: boolean;
    juicyway_enabled: boolean;
    credit_direct_enabled: boolean;
    credit_direct_min_amount: number;
    credit_direct_max_amount: number;
    oxygen_enabled: boolean;
    oxygen_available: boolean;
  };
}

export type MobilePayForMeSchedule = 'full' | 'installments';
export type MobilePayForMeMethod =
  | 'paystack'
  | 'bank_transfer'
  | 'korapay'
  | 'juicyway'
  | 'oxygen'
  | 'credit_direct';

export {
  formatPayForMeAmount,
  resolveMobilePayForMeOptions,
} from './pay-for-me-options';

export async function fetchMobilePayForMeRequest(
  token: string,
  options?: { merchantSlug?: string; accessToken?: string | null }
): Promise<MobilePayForMeRequest | null> {
  const slug = options?.merchantSlug?.trim() || TRACK_ORDER_MERCHANT_SLUG;
  const url = `${TRACK_ORDER_API_BASE_URL}/api/storefront/pay-for-me/${encodeURIComponent(token)}?merchant_slug=${encodeURIComponent(slug)}`;
  const headers: Record<string, string> = {};
  if (options?.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }
  const res = await fetch(
    url,
    Object.keys(headers).length > 0 ? { headers } : undefined
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Unable to load payment request.');
  return (await res.json()) as MobilePayForMeRequest;
}

export async function claimMobilePayForMeOxygenOrder(params: {
  token: string;
  merchantSlug: string;
  accessToken: string;
}): Promise<{ orderId: string; merchantId: string; alreadyClaimed: boolean }> {
  const url = `${TRACK_ORDER_API_BASE_URL}/api/storefront/pay-for-me/${encodeURIComponent(params.token)}/oxygen/claim`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.accessToken}`,
    },
    body: JSON.stringify({ merchant_slug: params.merchantSlug }),
  });
  const json = (await res.json().catch(() => null)) as {
    orderId?: string;
    merchantId?: string;
    alreadyClaimed?: boolean;
    error?: string;
  } | null;
  if (!res.ok || !json?.orderId) {
    throw new Error(json?.error || 'Could not start Oxygen financing.');
  }
  return {
    orderId: json.orderId,
    merchantId: String(json.merchantId ?? ''),
    alreadyClaimed: json.alreadyClaimed === true,
  };
}

export async function verifyMobilePayForMePayment(
  token: string,
  reference: string
): Promise<{ success: boolean; status: string }> {
  const url = `${TRACK_ORDER_API_BASE_URL}/api/storefront/pay-for-me/${encodeURIComponent(token)}/verify?reference=${encodeURIComponent(reference)}`;
  const res = await fetch(url);
  const json = (await res.json().catch(() => null)) as {
    success?: boolean;
    status?: string;
  } | null;
  return {
    success: json?.success === true,
    status: typeof json?.status === 'string' ? json.status : 'pending',
  };
}

export async function initializeMobilePayForMePayment(params: {
  token: string;
  merchantSlug: string;
  payerName: string;
  payerEmail: string;
  payerPhone: string;
  method: 'paystack' | 'bank_transfer' | 'korapay' | 'juicyway';
  accessToken?: string | null;
}): Promise<{
  reference?: string;
  authorization_url?: string;
  checkout_url?: string;
  dva?: MobilePayForMeVirtualAccount;
  crypto_payment?: {
    address: string;
    chain: string;
    currency: string;
    crypto_amount: string;
    confirmation_time: string;
  };
}> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.accessToken) {
    headers.Authorization = `Bearer ${params.accessToken}`;
  } else {
    const csrfRes = await fetch(`${TRACK_ORDER_API_BASE_URL}/api/csrf`, {
      credentials: 'include',
    });
    const csrf: unknown = await csrfRes.json().catch(() => null);
    if (
      !csrfRes.ok ||
      !csrf ||
      typeof csrf !== 'object' ||
      !('token' in csrf) ||
      typeof csrf.token !== 'string'
    ) {
      throw new Error('Unable to initialize payment security token.');
    }
    headers['x-csrf-token'] = csrf.token;
  }

  const url = `${TRACK_ORDER_API_BASE_URL}/api/storefront/pay-for-me/${encodeURIComponent(params.token)}/initialize`;
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({
      merchant_slug: params.merchantSlug,
      payer_name: params.payerName,
      payer_email: params.payerEmail,
      payer_phone: params.payerPhone,
      ...(params.method === 'bank_transfer'
        ? { gateway: 'paystack', payment_type: 'dva' }
        : { gateway: params.method }),
      ...(params.method === 'juicyway'
        ? { crypto_currency: 'USDT', crypto_chain: 'TRX' }
        : {}),
    }),
  });
  const json = (await res.json().catch(() => null)) as {
    error?: string;
  } | null;
  if (!res.ok) {
    throw new Error(json?.error || 'Could not initialize payment.');
  }
  return (json ?? {}) as ReturnType<
    typeof initializeMobilePayForMePayment
  > extends Promise<infer R>
    ? R
    : never;
}
