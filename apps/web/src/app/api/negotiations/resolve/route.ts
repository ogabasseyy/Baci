import { buildTelLink } from '@baci/shared/lib';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  authenticateApiRequest,
  getUserAccess,
  hasPermission,
} from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { notifyNegotiationResponseWithFallback } from '@/lib/negotiation-response-notifier';
import { resolvePayoutOnlyCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { negotiationCounterAmount } from '@/schemas/negotiation-counter-amount';

import { negotiationResolveSchema } from '@/schemas/negotiation-resolve';

const NEGOTIATION_RESPONSE_SELECT =
  'id, merchant_id, customer_id, customer_email, customer_phone, type, item_info, offered_price, counter_offer, status, merchant:merchants(payout_currency)';

type ResolvedNegotiation = {
  customer_email: string | null;
  customer_id: string | null;
  customer_phone: string | null;
  id: string;
  item_info: { name?: string | null; product_slug?: string | null } | null;
  merchant_id: string;
  merchant?: { payout_currency: string | null } | null;
  offered_price: number | null;
  counter_offer: number | null;
  status: string;
  type: string;
};

function jsonError(error: string, status: number, code?: string) {
  return NextResponse.json({ error, ...(code ? { code } : {}) }, { status });
}

class InvalidSavedNegotiationError extends Error {}

function notifyResolvedNegotiation({
  accessMerchantId,
  negotiation,
}: {
  accessMerchantId: string;
  negotiation: ResolvedNegotiation;
}) {
  const negotiationStatus = negotiation.status;
  if (
    negotiationStatus !== 'accepted' &&
    negotiationStatus !== 'rejected' &&
    negotiationStatus !== 'countered'
  ) {
    throw new InvalidSavedNegotiationError(
      'Negotiation has not been resolved yet'
    );
  }
  const resolvedStatus: 'accepted' | 'rejected' | 'countered' =
    negotiationStatus;

  const negotiationType = negotiation.type;
  if (negotiationType !== 'single' && negotiationType !== 'total') {
    throw new InvalidSavedNegotiationError('Invalid negotiation type');
  }
  const resolvedType: 'single' | 'total' = negotiationType;

  const savedCounterAmount = Number(negotiation.counter_offer);
  if (
    negotiationStatus === 'countered' &&
    !negotiationCounterAmount.safeParse(savedCounterAmount).success
  ) {
    throw new InvalidSavedNegotiationError(
      'Missing or invalid saved counter offer amount'
    );
  }
  const itemName = negotiation.item_info?.name ?? null;
  const savedOfferedPrice = Number(negotiation.offered_price);
  const acceptedPrice =
    negotiationStatus === 'accepted' &&
    negotiation.offered_price != null &&
    Number.isFinite(savedOfferedPrice)
      ? savedOfferedPrice
      : negotiationStatus === 'countered'
        ? savedCounterAmount
        : null;
  const productSlug = negotiation.item_info?.product_slug ?? null;

  return notifyNegotiationResponseWithFallback({
    acceptedPrice,
    currency: resolvePayoutOnlyCurrencyConfig(negotiation.merchant ?? {}).code,
    customerEmail: negotiation.customer_email,
    customerId: negotiation.customer_id,
    itemName,
    merchantId: accessMerchantId,
    negotiationId: negotiation.id,
    negotiationType: resolvedType,
    productSlug,
    status: resolvedStatus,
  });
}

export async function POST(request: NextRequest) {
  const {
    user,
    error: authError,
    supabase,
  } = await authenticateApiRequest(request);

  if (authError || !user || !supabase) {
    return jsonError('Unauthorized', 401);
  }

  const access = await getUserAccess(supabase);
  if (!access || !hasPermission(access, 'orders', 'edit')) {
    return jsonError('Forbidden', 403);
  }

  const csrf = await checkCsrfProtection(request);
  if (!csrf.valid) {
    return (
      csrf.response ??
      NextResponse.json({ error: 'Invalid CSRF token' }, { status: 403 })
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError('Invalid JSON payload', 400);
  }

  const parsed = negotiationResolveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid request', details: z.flattenError(parsed.error) },
      { status: 400 }
    );
  }

  const { negotiationId, status, counterOffer } = parsed.data;
  let previousCounterOffer: number | null = null;
  if (status === 'countered') {
    const { data: pending, error } = await supabase
      .from('negotiation_requests')
      .select('counter_offer')
      .eq('id', negotiationId)
      .eq('merchant_id', access.merchantId)
      .eq('status', 'pending')
      .maybeSingle<{ counter_offer: number | null }>();
    if (error) {
      return jsonError(
        'Failed to resolve. Please try again.',
        502,
        'update_failed'
      );
    }
    if (!pending) {
      return jsonError(
        'This request was already handled. Pull to refresh.',
        409,
        'already_resolved'
      );
    }
    previousCounterOffer = pending.counter_offer;
  }

  // A counter closes this request. A new round starts with a new customer offer.
  const update = supabase
    .from('negotiation_requests')
    .update({
      status,
      ...(status === 'countered' ? { counter_offer: counterOffer } : {}),
    })
    .eq('id', negotiationId)
    .eq('merchant_id', access.merchantId)
    .eq('status', 'pending');
  if (status === 'countered') {
    if (previousCounterOffer === null) {
      update.is('counter_offer', null);
    } else {
      update.eq('counter_offer', previousCounterOffer);
    }
  }
  const { data: negotiation, error: updateError } = await update
    .select(NEGOTIATION_RESPONSE_SELECT)
    .single<ResolvedNegotiation>();

  if (updateError && updateError.code !== 'PGRST116') {
    return jsonError(
      'Failed to resolve. Please try again.',
      502,
      'update_failed'
    );
  }

  if (!negotiation) {
    return jsonError(
      'This request was already handled. Pull to refresh.',
      409,
      'already_resolved'
    );
  }

  try {
    const result = await notifyResolvedNegotiation({
      accessMerchantId: access.merchantId,
      negotiation,
    });
    const hasManualContact = Boolean(buildTelLink(negotiation.customer_phone));
    return NextResponse.json({
      status,
      ...result,
      ...(hasManualContact ? { manualContactAvailable: true } : {}),
    });
  } catch (error) {
    const rollback = supabase
      .from('negotiation_requests')
      .update({
        status: 'pending',
        ...(status === 'countered'
          ? { counter_offer: previousCounterOffer }
          : {}),
      })
      .eq('id', negotiationId)
      .eq('merchant_id', access.merchantId)
      .eq('status', status);
    if (status === 'countered') {
      if (negotiation.counter_offer == null) {
        rollback.is('counter_offer', null);
      } else {
        rollback.eq('counter_offer', negotiation.counter_offer);
      }
    }
    const { data: rolledBack, error: rollbackError } = await rollback
      .select('id')
      .maybeSingle<{ id: string }>();

    const { logger } = await import('@/lib/logger');
    logger.error({
      message: 'Failed to resolve negotiation request',
      error,
      negotiationId,
      rollbackError,
      rolledBack: Boolean(rolledBack),
    });

    if (rollbackError || !rolledBack) {
      return jsonError(
        'Failed to notify the customer and restore request state. Please refresh before retrying.',
        500,
        'rollback_failed'
      );
    }

    if (error instanceof InvalidSavedNegotiationError) {
      return jsonError(
        'The saved negotiation data was invalid. Please refresh the request.',
        422,
        'invalid_saved_negotiation'
      );
    }

    return jsonError(
      'Failed to notify the customer. Please try again.',
      502,
      'notification_failed'
    );
  }
}
