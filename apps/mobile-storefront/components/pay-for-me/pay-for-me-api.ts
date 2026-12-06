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

export function resolveMobilePayForMeOptions(data: MobilePayForMeRequest) {
  const isNgn = data.currency.trim().toUpperCase() === 'NGN';
  const amount = data.outstanding_balance;
  const { capabilities } = data;
  const fullMethods: Array<
    'paystack' | 'bank_transfer' | 'korapay' | 'juicyway'
  > = [];

  if (!data.oxygen_claimed) {
    if (
      isNgn &&
      capabilities.paystack_enabled &&
      capabilities.paystack_subaccount_configured
    ) {
      fullMethods.push('paystack');
    }
    if (
      isNgn &&
      capabilities.paystack_enabled &&
      capabilities.paystack_subaccount_configured &&
      capabilities.wallet_paystack_dva_enabled &&
      data.retained_shipping_kobo === 0
    ) {
      fullMethods.push('bank_transfer');
    }
    if (capabilities.korapay_enabled) fullMethods.push('korapay');
    if (isNgn && capabilities.juicyway_enabled) fullMethods.push('juicyway');
  }

  const installmentMethods: Array<'oxygen' | 'credit_direct'> = [];
  let oxygenBlockedReason: string | null = null;
  const oxygenEnabled =
    isNgn &&
    amount > 0 &&
    capabilities.oxygen_enabled &&
    capabilities.oxygen_available;
  if (oxygenEnabled) {
    if (data.oxygen_claimed && !data.oxygen_claimed_by_me) {
      oxygenBlockedReason =
        'Another payer has already started an Oxygen plan for this order.';
    } else if (data.has_local_credit) {
      oxygenBlockedReason =
        'Oxygen cannot be combined with store credit on this order.';
    } else if (
      !data.oxygen_claimed_by_me &&
      (data.has_gateway_attempt || Boolean(data.virtual_account))
    ) {
      oxygenBlockedReason =
        'Oxygen is unavailable after a bank transfer or card payment attempt has started.';
    } else {
      installmentMethods.push('oxygen');
    }
  }
  if (
    isNgn &&
    capabilities.credit_direct_enabled &&
    amount >= capabilities.credit_direct_min_amount &&
    amount <= capabilities.credit_direct_max_amount &&
    !data.oxygen_claimed
  ) {
    installmentMethods.push('credit_direct');
  }

  return { fullMethods, installmentMethods, oxygenBlockedReason };
}

export async function fetchMobilePayForMeRequest(
  token: string
): Promise<MobilePayForMeRequest | null> {
  const url = `${TRACK_ORDER_API_BASE_URL}/api/storefront/pay-for-me/${encodeURIComponent(token)}?merchant_slug=${encodeURIComponent(TRACK_ORDER_MERCHANT_SLUG)}`;
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Unable to load payment request.');
  return (await res.json()) as MobilePayForMeRequest;
}

export async function initializeMobilePayForMePayment(params: {
  token: string;
  merchantSlug: string;
  payerName: string;
  payerEmail: string;
  payerPhone: string;
  method: 'paystack' | 'bank_transfer' | 'korapay' | 'juicyway';
}): Promise<{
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
  const url = `${TRACK_ORDER_API_BASE_URL}/api/storefront/pay-for-me/${encodeURIComponent(params.token)}/initialize`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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
