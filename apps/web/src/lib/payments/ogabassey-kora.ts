import 'server-only';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { OGABASSEY_MERCHANT_ID, OGABASSEY_URL } from '@/config/ogabassey';

const API = 'https://api.korapay.com/merchant/api/v1';
const PREFIX = 'BAC-OGK-';
const currency = 'NGN';

export interface DirectKoraOrder {
  merchantId: string;
  orderId: string;
  amount: number;
}

// Kora verifies NGN amounts as either JSON numbers or decimal strings.
const money = z
  .union([
    z.number(),
    z
      .string()
      .regex(/^\d+(?:\.\d{1,2})?$/)
      .transform(Number),
  ])
  .pipe(z.number().nonnegative().multipleOf(0.01));
const chargeSchema = z.object({
  reference: z.string(),
  amount: money,
  amount_paid: money.optional(),
  fee: money,
  currency: z.literal(currency),
  status: z.literal('success'),
});

function secret() {
  const key = process.env.OGABASSEY_KORAPAY_SECRET_KEY?.trim();
  return key && key !== process.env.KORAPAY_SECRET_KEY?.trim() ? key : null;
}

function enabled() {
  return process.env.OGABASSEY_KORAPAY_DIRECT_NO_PLATFORM_FEE === 'true';
}

function reserved(reference: unknown): boolean {
  return typeof reference === 'string' && reference.startsWith(PREFIX);
}

// The order tag is a consistency check, never authorization. Always use the
// merchant and order from the stored transaction or proof-bound snapshot.
function orderTag(orderId: string) {
  return createHash('sha256').update(orderId).digest('hex').slice(0, 16);
}

function matches(
  reference: string,
  order?: DirectKoraOrder
): order is DirectKoraOrder {
  return (
    !!order &&
    order.merchantId === OGABASSEY_MERCHANT_ID &&
    !!order.orderId &&
    Number.isFinite(order.amount) &&
    order.amount > 0 &&
    /^BAC-OGK-[A-Z0-9]{12}-[a-f0-9]{16}$/.test(reference) &&
    reference.endsWith(`-${orderTag(order.orderId)}`)
  );
}

function evidence(
  reference: string,
  order: DirectKoraOrder,
  response: unknown
) {
  const charge = chargeSchema.safeParse(response);
  if (
    !matches(reference, order) ||
    !charge.success ||
    charge.data.reference !== reference ||
    charge.data.amount !== order.amount ||
    (charge.data.amount_paid !== undefined &&
      charge.data.amount_paid !== order.amount) ||
    charge.data.fee > order.amount
  )
    throw new Error('Invalid direct Kora payment evidence');
  const { amount, fee, currency, status } = charge.data;
  return { amount, fee, currency, status, reference };
}

async function request(path: string, init: RequestInit) {
  const key = secret();
  if (!key) throw new Error('Direct Kora checkout unavailable');
  const result = await fetch(API + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    cache: 'no-store',
    redirect: 'error',
    signal: init.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000),
  });
  if (!result.ok) throw new Error('Direct Kora request failed');
  return z
    .object({ status: z.literal(true), data: z.unknown() })
    .parse(await result.json()).data;
}

// Never use the platform account for a reserved reference, even during a
// rollout pause. The activation switch controls new charges only.
export const ogabasseyKora = {
  reserved,
  async record(
    args: DirectKoraOrder & {
      supabase: Pick<SupabaseClient, 'rpc'>;
      reference: string;
      storedReference?: string | null;
      gatewayResponse: unknown;
      platformFee?: number | string | null;
    }
  ) {
    if (
      args.storedReference !== args.reference ||
      args.platformFee == null ||
      Number(args.platformFee) !== 0
    )
      throw new Error('Inconsistent direct Kora transaction');
    const charge = evidence(args.reference, args, args.gatewayResponse);
    // Same replay-safe direct ledger as PiggyVest. No Baci wallet movement.
    const { error } = await args.supabase.rpc('record_merchant_settlement_v2', {
      p_description: 'Order payment via Korapay (direct to Ogabassey)',
      p_gateway: 'korapay',
      p_gateway_fee: charge.fee,
      p_gateway_reference: args.reference,
      p_gross_amount: args.amount,
      p_merchant_id: args.merchantId,
      p_metadata: {
        korapay_reference: args.reference,
        verified_gateway_fee: charge.fee,
      },
      p_platform_fee: 0,
      p_settlement_type: 'direct_to_merchant',
      p_source_id: args.orderId,
      p_source_type: 'order',
    });
    if (error) throw error;
    return {
      gateway_fee: charge.fee,
      platform_fee: 0,
      gross_amount: args.amount,
    };
  },
  selected(merchantId: string) {
    return (
      merchantId === OGABASSEY_MERCHANT_ID &&
      (process.env.OGABASSEY_KORAPAY_DIRECT_NO_PLATFORM_FEE !== undefined ||
        !!process.env.OGABASSEY_KORAPAY_SECRET_KEY?.trim())
    );
  },
  ready() {
    return enabled() && !!secret();
  },
  reference(orderId: string, nonce: string) {
    return `${PREFIX}${nonce}-${orderTag(orderId)}`;
  },
  async initialize(
    order: DirectKoraOrder,
    reference: string,
    customer: { name: string; email: string },
    notificationUrl: string
  ) {
    if (!enabled() || !matches(reference, order))
      throw new Error('Invalid direct Kora checkout');
    try {
      const data = await request('/charges/initialize', {
        method: 'POST',
        body: JSON.stringify({
          reference,
          amount: order.amount,
          currency,
          customer,
          notification_url: notificationUrl,
          merchant_bears_cost: true,
          redirect_url: `${OGABASSEY_URL}/checkout/success`,
          narration: 'Payment to Ogabassey',
        }),
      });
      const result = z
        .object({ reference: z.literal(reference), checkout_url: z.url() })
        .parse(data);
      const url = new URL(result.checkout_url);
      if (
        url.origin !== 'https://checkout.korapay.com' ||
        url.username ||
        url.password
      )
        throw new Error();
      return {
        reference,
        checkout_url: url.href,
        authorization_url: url.href,
        platformFee: 0,
        merchantAmount: order.amount,
      };
    } catch {
      throw new Error('Direct Kora checkout unavailable');
    }
  },
  async verify(
    reference: string,
    order?: DirectKoraOrder,
    signal?: AbortSignal
  ) {
    const failure = {
      success: false as const,
      code: 'KORA_UNAVAILABLE',
      error: 'Direct Kora payment not confirmed',
    };
    if (!matches(reference, order))
      return { ...failure, code: 'KORA_BINDING_MISMATCH' };
    try {
      const data = await request(`/charges/${reference}`, {
        method: 'GET',
        signal,
      });
      return { success: true as const, data: evidence(reference, order, data) };
    } catch {
      return failure;
    }
  },
  // null delegates only non-reserved references to the legacy handler.
  webhook(signature: string | null, raw: string): boolean | null {
    let body: { reference?: unknown; data?: { reference?: unknown } };
    try {
      body = JSON.parse(raw);
    } catch {
      return null;
    }
    const reference = body?.data?.reference;
    if (!reserved(reference) && !reserved(body?.reference)) return null;
    const key = secret();
    if (
      !key ||
      !signature ||
      !/^[a-fA-F0-9]{64}$/.test(signature) ||
      !reserved(reference) ||
      (body.reference !== undefined && body.reference !== reference)
    )
      return false;
    const expected = createHmac('sha256', key)
      .update(JSON.stringify(body.data))
      .digest();
    return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
  },
};
