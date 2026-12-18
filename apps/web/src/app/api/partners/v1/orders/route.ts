import { createHash, randomUUID } from 'node:crypto';
import { createStorefrontOrderRpcClient } from '@/lib/checkout/storefront-order-rpc-client';
import { readBoundedJsonBody } from '@/lib/events/read-bounded-json-body';
import { logger } from '@/lib/logger';
import { createShippingQuoteRouteProof } from '@/lib/shipping/shipping-quote-route-proof';
import { createAnonClient } from '@/lib/supabase/anon';
import { checkTenantRateLimitDetailed } from '@/lib/tenant-rate-limit';
import { partnerOrderReceiptSchema } from '@/schemas/partner-order-receipt';
import { orderSchema } from '@/schemas/partner-order-submission';
import { authorizePartnerProfile } from '../partner-profile';
import { getPartnerProfiles } from '../partner-profiles';
import { preparePartnerInvoicePayment } from './prepare-partner-invoice-payment';

const creditReviewReasons = new Set([
  'partner_quote_economics_invalid',
  'partner_quote_economics_mismatch',
  'partner_recipient_incomplete',
  'partner_credit_order_changed',
  'partner_order_tax_changed',
  'partner_order_price_or_items_changed',
]);

export async function POST(request: Request) {
  const requestId = randomUUID();
  const headers = { 'Cache-Control': 'private, no-store' };
  function invalid(status: number, code: string, additionalHeaders = {}) {
    return Response.json(
      { error: { code }, request_id: requestId },
      { status, headers: { ...headers, ...additionalHeaders } }
    );
  }
  const access = authorizePartnerProfile(
    request.headers.get('authorization'),
    'orders:write',
    getPartnerProfiles()
  );
  if (!access.ok) {
    return access.reason === 'scope_required'
      ? invalid(403, 'SCOPE_REQUIRED')
      : invalid(401, 'UNAUTHORIZED', { 'WWW-Authenticate': 'Bearer' });
  }

  const key = request.headers.get('Idempotency-Key');
  if (!key || !/^[A-Za-z0-9_.:-]{16,128}$/.test(key)) {
    return invalid(400, 'INVALID_IDEMPOTENCY_KEY');
  }
  const body = await readBoundedJsonBody(request, 8192);
  if (!body.ok) {
    return body.reason === 'too_large'
      ? invalid(413, 'PAYLOAD_TOO_LARGE')
      : invalid(400, 'INVALID_REQUEST');
  }
  const parsed = orderSchema.safeParse(body.body);
  if (!parsed.success) return invalid(400, 'INVALID_REQUEST');

  const { connectionId, merchantId } = access;
  const credit = parsed.data.settlement_method === 'ship_on_credit';
  if (credit && !access.profile.delivery.shipOnCredit) {
    return invalid(403, 'CREDIT_HANDOFF_DISABLED');
  }
  const action = credit
    ? 'submit_partner_credit_order'
    : 'submit_partner_order';
  try {
    const limit = await checkTenantRateLimitDetailed(
      'partner-order-submit',
      connectionId,
      {
        maxRequests: 30,
        windowMs: 60_000,
      }
    );
    if (limit.verdict === 'unavailable')
      return invalid(503, 'ORDER_INTAKE_UNAVAILABLE');
    if (limit.verdict === 'denied') {
      const now = Date.now();
      const retryAfter = Math.max(
        1,
        Math.ceil(((limit.resetAt ?? now + 60_000) - now) / 1000)
      );
      return invalid(429, 'RATE_LIMITED', {
        'Retry-After': String(retryAfter),
      });
    }

    const { quote_id, partner_order_id, ...submission } = parsed.data;
    const idempotencyHash = createHash('sha256').update(key).digest('hex');
    const proof = createShippingQuoteRouteProof({
      action,
      merchantId,
      subjectId: quote_id,
      payload: {
        connection_id: connectionId,
        partner_order_id,
        idempotency_hash: idempotencyHash,
        submission,
      },
    });
    const fallbackClient = createAnonClient();
    const db = credit
      ? createStorefrontOrderRpcClient({
          fallbackClient,
          hasCanonicalDeliveryMetadata: false,
          merchantId,
          userId: null,
        })
      : fallbackClient;
    const { data, error } = await db.rpc(action, {
      p_quote_id: quote_id,
      p_merchant_id: merchantId,
      p_connection_id: connectionId,
      p_partner_order_id: partner_order_id,
      p_idempotency_hash: idempotencyHash,
      p_submission: submission,
      p_route_proof: proof,
    });

    if (error?.code === 'P0002' && error.message === 'partner_quote_not_found')
      return invalid(404, 'QUOTE_NOT_FOUND');
    if (
      credit &&
      error?.code === '22023' &&
      error.message === 'partner_credit_quote_expired'
    )
      return invalid(409, 'QUOTE_EXPIRED');
    if (credit && error?.code === 'PBC01') {
      logger.warn({
        message: 'Partner credit handoff requires review',
        connectionId,
        requestId,
        reason: creditReviewReasons.has(error.message)
          ? error.message
          : 'unknown',
      });
      return invalid(409, 'ORDER_REVIEW_REQUIRED');
    }
    if (
      credit &&
      error?.code === '22023' &&
      error.message === 'invalid_partner_credit_order'
    ) {
      // The route has already validated the request. An RPC rejection here
      // indicates a mismatch with the server's credit handoff configuration.
      logger.warn({
        message: 'Partner credit handoff failed its database intake guard',
        connectionId,
        requestId,
      });
      return invalid(503, 'ORDER_INTAKE_UNAVAILABLE');
    }
    if (
      credit &&
      error?.code === '42501' &&
      error.message === 'invalid_partner_credit_order_proof'
    ) {
      logger.warn({
        message: 'Partner credit handoff proof rejected',
        connectionId,
        requestId,
      });
      return invalid(403, 'INVALID_CREDIT_HANDOFF_PROOF');
    }
    if (
      error?.code === '22023' &&
      error.message === 'partner_order_payment_amount_mismatch'
    )
      return invalid(409, 'ORDER_AMOUNT_MISMATCH');
    if (error?.code === '23505') {
      if (error.message === 'partner_order_conflict')
        return invalid(409, 'ORDER_CONFLICT');
      logger.warn({
        message: 'Unexpected partner order uniqueness conflict',
        connectionId,
        requestId,
      });
      return invalid(503, 'ORDER_INTAKE_UNAVAILABLE');
    }
    if (error) throw new Error('Partner order intake storage unavailable');
    const reply = partnerOrderReceiptSchema.safeParse(data);
    if (!reply.success) {
      logger.error({
        message: 'Invalid partner order intake receipt',
        connectionId,
        requestId,
      });
      return invalid(500, 'ORDER_RESPONSE_INVALID');
    }
    const invoicePayment =
      credit && reply.data.status === 'accepted'
        ? await preparePartnerInvoicePayment({
            db,
            merchantId,
            connectionId,
            orderId: reply.data.order_id,
            recipient: submission.recipient,
            requestId,
          })
        : undefined;
    return Response.json(
      {
        ...reply.data,
        ...(invoicePayment ? { invoice_payment: invoicePayment } : {}),
        request_id: requestId,
      },
      { status: reply.data.status === 'accepted' ? 200 : 202, headers }
    );
  } catch {
    logger.warn({
      message: 'Partner order intake unavailable',
      connectionId,
      requestId,
    });
    return invalid(503, 'ORDER_INTAKE_UNAVAILABLE');
  }
}
