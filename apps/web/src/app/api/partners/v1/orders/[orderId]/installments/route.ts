import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { getPiggyvestApiConfig } from '@/env';
import { readBoundedJsonBody } from '@/lib/events/read-bounded-json-body';
import { logger } from '@/lib/logger';
import { PiggyvestApiError } from '@/lib/piggyvest/client';
import { isPiggyvestKilled } from '@/lib/piggyvest/piggyvest-kill-switch';
import { reservePiggyvestDisposableAccount } from '@/lib/piggyvest/wallet-funding';
import { createShippingQuoteRouteProof } from '@/lib/shipping/shipping-quote-route-proof';
import { createAnonClient } from '@/lib/supabase/anon';
import { checkTenantRateLimitDetailed } from '@/lib/tenant-rate-limit';
import { partnerInvoicePaymentSchema } from '@/schemas/partner-order-tracking';
import { authorizePartnerProfile } from '../../../partner-profile';
import { getPartnerProfiles } from '../../../partner-profiles';

const inputSchema = z.strictObject({ amount_minor: z.int().positive() });
const resultSchema = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('created'),
    reference: z.string().min(1),
    wallet_id: z.string().min(1),
    expiry_minutes: z.int().positive(),
  }),
  z.object({
    outcome: z.literal('active'),
    // Match the labels used by attach_piggyvest_order_account when
    // the signed reservation event omits the optional display names.
    account: partnerInvoicePaymentSchema.shape.account.unwrap().extend({
      account_name: z
        .string()
        .nullish()
        .transform((name) => name?.trim() || 'Account'),
      bank_name: z
        .string()
        .nullish()
        .transform((name) => name?.trim() || 'Bank transfer'),
    }),
  }),
  z.object({
    outcome: z.enum([
      'pending',
      'received',
      'paid',
      'review',
      'not_found',
      'conflict',
      'closed',
      'expired',
      'amount_exceeds_balance',
      'in_progress',
    ]),
  }),
]);

export async function POST(
  request: Request,
  { params }: { params: Promise<{ orderId: string }> }
) {
  const requestId = randomUUID();
  const reply = (status: number, body: Record<string, unknown>) =>
    Response.json(
      { ...body, request_id: requestId },
      { status, headers: { 'Cache-Control': 'private, no-store' } }
    );
  const fail = (status: number, code: string) =>
    reply(status, { error: { code } });
  const access = authorizePartnerProfile(
    request.headers.get('authorization'),
    'orders:write',
    getPartnerProfiles()
  );
  if (!access.ok)
    return access.reason === 'scope_required'
      ? fail(403, 'SCOPE_REQUIRED')
      : fail(401, 'UNAUTHORIZED');
  const { merchantId, connectionId } = access;
  if (
    merchantId !== OGABASSEY_MERCHANT_ID ||
    !access.profile.delivery.shipOnCredit
  ) {
    return fail(403, 'INSTALLMENTS_UNAVAILABLE');
  }
  const orderId = z.uuid().safeParse((await params).orderId);
  const key = request.headers.get('Idempotency-Key');
  if (!key || !/^[A-Za-z0-9_.:-]{16,128}$/.test(key))
    return fail(400, 'INVALID_IDEMPOTENCY_KEY');
  const body = await readBoundedJsonBody(request, 1024);
  if (!body.ok)
    return body.reason === 'too_large'
      ? fail(413, 'PAYLOAD_TOO_LARGE')
      : fail(400, 'INVALID_REQUEST');
  const input = inputSchema.safeParse(body.body);
  if (!orderId.success || !input.success) return fail(400, 'INVALID_REQUEST');
  const amount = input.data.amount_minor;
  try {
    const limit = await checkTenantRateLimitDetailed(
      'partner-invoice-installment',
      connectionId,
      {
        maxRequests: 30,
        windowMs: 60_000,
      }
    );
    if (limit.verdict === 'denied') return fail(429, 'RATE_LIMITED');
    if (limit.verdict !== 'allowed' || isPiggyvestKilled())
      return fail(503, 'INSTALLMENTS_UNAVAILABLE');
    const config = getPiggyvestApiConfig();
    if (!config) return fail(503, 'INSTALLMENTS_UNAVAILABLE');
    const keyHash = createHash('sha256').update(key).digest('hex');
    const db = createAnonClient();
    const { error, data } = await db.rpc(
      'request_partner_piggyvest_installment',
      {
        p_merchant_id: merchantId,
        p_order_id: orderId.data,
        p_connection_id: connectionId,
        p_amount_minor: amount,
        p_idempotency_hash: keyHash,
        p_route_proof: createShippingQuoteRouteProof({
          action: 'request_partner_piggyvest_installment',
          merchantId,
          subjectId: orderId.data,
          payload: {
            connection_id: connectionId,
            amount_minor: amount,
            idempotency_hash: keyHash,
          },
        }),
      }
    );
    const parsed = resultSchema.safeParse(data);
    if (error || !parsed.success) return fail(503, 'INSTALLMENTS_UNAVAILABLE');
    const result = parsed.data;
    switch (result.outcome) {
      case 'created':
        // Only the transaction that created this attempt can call PiggyVest.
        // A lost response can still be followed by the signed attach webhook.
        try {
          await reservePiggyvestDisposableAccount(config, {
            walletId: result.wallet_id,
            name: 'Ogabassey',
            expiryMinutes: result.expiry_minutes,
            expectedAmountKobo: amount,
            reference: result.reference,
            paymentPolicy: 'EXACT_ONLY',
          });
        } catch (error) {
          if (
            error instanceof PiggyvestApiError &&
            (error.declined ||
              error.code === 'PIGGYVEST_AUTH_ERROR' ||
              error.code === 'PIGGYVEST_RELAY_UNAVAILABLE')
          ) {
            const closed = await db.rpc('fail_partner_piggyvest_installment', {
              p_order_id: orderId.data,
              p_merchant_id: merchantId,
              p_connection_id: connectionId,
              p_reference: result.reference,
              p_route_proof: createShippingQuoteRouteProof({
                action: 'fail_partner_piggyvest_installment',
                merchantId,
                subjectId: orderId.data,
                payload: {
                  connection_id: connectionId,
                  reference: result.reference,
                },
              }),
            });
            if (!closed.error && closed.data === true)
              return fail(502, 'INSTALLMENT_RESERVATION_REFUSED');
          }
          // Unknown provider outcomes retain the attempt for the attach webhook.
          throw error;
        }
        return reply(202, { status: 'pending', amount_minor: amount });
      case 'pending':
      case 'received':
        return reply(202, { status: result.outcome, amount_minor: amount });
      case 'active':
        return reply(200, {
          status: 'active',
          amount_minor: amount,
          account: result.account,
        });
      case 'paid':
        return reply(200, { status: 'paid', amount_minor: amount });
      case 'not_found':
        return fail(404, 'ORDER_NOT_FOUND');
      default:
        return fail(409, `INSTALLMENT_${result.outcome.toUpperCase()}`);
    }
  } catch {
    logger.warn({
      message: 'Partner PiggyVest installment unavailable',
      connectionId,
      requestId,
    });
    return fail(503, 'INSTALLMENTS_UNAVAILABLE');
  }
}
