import { isValidPayForMeToken } from '@baci/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';

export interface PayForMeOrderItem {
  id: string;
  name: string;
  variant_name: string | null;
  condition: string | null;
  quantity: number;
  price: number;
  image_url: string | null;
}

export interface PayForMeVirtualAccount {
  account_number: string;
  bank_name: string | null;
  account_name: string | null;
  expires_at: string | null;
}

export interface PayForMePendingCrypto {
  address: string;
  chain: string;
  currency: string;
  crypto_amount: string;
  confirmation_time: string;
  reference: string;
}

export interface PayForMeRequestPayload {
  token: string;
  order_id: string;
  order_number: string;
  merchant: {
    id: string;
    slug: string;
    business_name: string;
    logo_url: string | null;
    country: string | null;
    support_email: string | null;
    support_phone: string | null;
  };
  requester_display_name: string;
  payer_name: string | null;
  note: string | null;
  currency: string;
  subtotal: number;
  shipping_fee: number;
  tax_amount: number;
  discount_amount: number;
  gift_wrapping_fee: number;
  total: number;
  amount_paid: number;
  outstanding_balance: number;
  retained_shipping_kobo: number;
  payment_status: string;
  shipping_status: string | null;
  payment_method: string | null;
  expires_at: string;
  is_expired: boolean;
  is_paid: boolean;
  is_cancelled: boolean;
  has_gateway_attempt: boolean;
  has_local_credit: boolean;
  oxygen_claimed: boolean;
  oxygen_claimed_by_me: boolean;
  capabilities: {
    paystack_enabled: boolean;
    paystack_subaccount_configured: boolean;
    korapay_enabled: boolean;
    wallet_paystack_dva_enabled: boolean;
    juicyway_enabled: boolean;
    credit_direct_enabled: boolean;
    credit_direct_min_amount: number;
    credit_direct_max_amount: number;
    oxygen_enabled: boolean;
    oxygen_available: boolean;
  };
  items: PayForMeOrderItem[];
  virtual_account: PayForMeVirtualAccount | null;
  pending_crypto_payment?: PayForMePendingCrypto | null;
  has_pending_juicyway_session?: boolean;
}

function toNum(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function parseItems(raw: unknown): PayForMeOrderItem[] {
  if (!Array.isArray(raw)) return [];
  const items: PayForMeOrderItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.id !== 'string' || typeof rec.name !== 'string') continue;
    items.push({
      id: rec.id,
      name: rec.name,
      variant_name:
        typeof rec.variant_name === 'string' ? rec.variant_name : null,
      condition: typeof rec.condition === 'string' ? rec.condition : null,
      quantity: Math.max(1, Math.trunc(toNum(rec.quantity, 1))),
      price: Math.max(0, toNum(rec.price, 0)),
      image_url: typeof rec.image_url === 'string' ? rec.image_url : null,
    });
  }
  return items;
}

function parseVirtualAccount(raw: unknown): PayForMeVirtualAccount | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.account_number !== 'string' || !rec.account_number.trim()) {
    return null;
  }
  return {
    account_number: rec.account_number.trim(),
    bank_name: typeof rec.bank_name === 'string' ? rec.bank_name : null,
    account_name:
      typeof rec.account_name === 'string' ? rec.account_name : null,
    expires_at: typeof rec.expires_at === 'string' ? rec.expires_at : null,
  };
}

export function parsePendingCryptoPayment(
  raw: unknown
): PayForMePendingCrypto | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.address !== 'string' || !rec.address.trim()) {
    return null;
  }
  return {
    address: rec.address.trim(),
    chain:
      typeof rec.chain === 'string' && rec.chain.trim()
        ? rec.chain.trim()
        : 'TRX',
    currency:
      typeof rec.currency === 'string' && rec.currency.trim()
        ? rec.currency.trim()
        : 'USDT',
    crypto_amount:
      typeof rec.crypto_amount === 'string' ? rec.crypto_amount.trim() : '',
    confirmation_time:
      typeof rec.confirmation_time === 'string'
        ? rec.confirmation_time.trim()
        : '',
    reference: typeof rec.reference === 'string' ? rec.reference.trim() : '',
  };
}

export async function loadStorefrontPayForMeRequest(params: {
  supabase: Pick<SupabaseClient, 'rpc'>;
  merchantSlug: string;
  token: string;
}): Promise<PayForMeRequestPayload | null> {
  const token = params.token.trim();
  if (!isValidPayForMeToken(token)) {
    return null;
  }
  const normalizedSlug = params.merchantSlug.trim().toLowerCase();
  if (!normalizedSlug) {
    return null;
  }

  const resolvedSlug =
    (await getCurrentSlugForAlias(normalizedSlug)) ?? normalizedSlug;

  const { data, error } = await params.supabase.rpc(
    'get_storefront_pay_for_me_request',
    {
      p_merchant_slug: resolvedSlug,
      p_token: token,
    }
  );

  if (error) {
    return null;
  }

  const row = (Array.isArray(data) ? data[0] : data) as Record<
    string,
    unknown
  > | null;
  if (!row || typeof row.order_id !== 'string') {
    return null;
  }

  return {
    token,
    order_id: row.order_id,
    order_number:
      typeof row.order_number === 'string'
        ? row.order_number
        : row.order_id.slice(0, 8).toUpperCase(),
    merchant: {
      id: String(row.merchant_id ?? ''),
      slug: String(row.merchant_slug ?? resolvedSlug),
      business_name: String(row.merchant_business_name ?? ''),
      logo_url:
        typeof row.merchant_logo_url === 'string'
          ? row.merchant_logo_url
          : null,
      country:
        typeof row.merchant_country === 'string' ? row.merchant_country : null,
      support_email:
        typeof row.merchant_support_email === 'string'
          ? row.merchant_support_email
          : null,
      support_phone:
        typeof row.merchant_support_phone === 'string'
          ? row.merchant_support_phone
          : null,
    },
    requester_display_name:
      typeof row.requester_display_name === 'string' &&
      row.requester_display_name.trim()
        ? row.requester_display_name.trim()
        : 'Someone',
    payer_name: typeof row.payer_name === 'string' ? row.payer_name : null,
    note: typeof row.note === 'string' ? row.note : null,
    currency:
      typeof row.currency === 'string' && row.currency.trim()
        ? row.currency.trim().toUpperCase()
        : 'NGN',
    subtotal: toNum(row.subtotal),
    shipping_fee: toNum(row.shipping_fee),
    tax_amount: toNum(row.tax_amount),
    discount_amount: toNum(row.discount_amount),
    gift_wrapping_fee: toNum(row.gift_wrapping_fee),
    total: toNum(row.total),
    amount_paid: toNum(row.amount_paid),
    outstanding_balance: Math.max(0, toNum(row.outstanding_balance)),
    retained_shipping_kobo: Math.max(
      0,
      Math.trunc(toNum(row.retained_shipping_kobo))
    ),
    payment_status:
      typeof row.payment_status === 'string' ? row.payment_status : 'unpaid',
    shipping_status:
      typeof row.shipping_status === 'string' ? row.shipping_status : null,
    payment_method:
      typeof row.payment_method === 'string' ? row.payment_method : null,
    expires_at: typeof row.expires_at === 'string' ? row.expires_at : '',
    is_expired: row.is_expired === true,
    is_paid: row.is_paid === true,
    is_cancelled: row.is_cancelled === true,
    has_gateway_attempt: row.has_gateway_attempt === true,
    has_local_credit: row.has_local_credit === true,
    oxygen_claimed: row.oxygen_claimed === true,
    oxygen_claimed_by_me: row.oxygen_claimed_by_me === true,
    capabilities: {
      paystack_enabled: row.paystack_enabled === true,
      paystack_subaccount_configured:
        row.paystack_subaccount_configured === true,
      korapay_enabled: row.korapay_enabled === true,
      wallet_paystack_dva_enabled: row.wallet_paystack_dva_enabled === true,
      juicyway_enabled: row.juicyway_enabled === true,
      credit_direct_enabled: row.credit_direct_enabled === true,
      credit_direct_min_amount: toNum(row.credit_direct_min_amount, 10000),
      credit_direct_max_amount: toNum(row.credit_direct_max_amount, 5000000),
      oxygen_enabled: row.oxygen_enabled === true,
      oxygen_available: row.oxygen_available === true,
    },
    items: parseItems(row.items),
    virtual_account: parseVirtualAccount(row.virtual_account),
    pending_crypto_payment: parsePendingCryptoPayment(
      row.pending_crypto_payment
    ),
    has_pending_juicyway_session: row.has_pending_juicyway_session === true,
  };
}
