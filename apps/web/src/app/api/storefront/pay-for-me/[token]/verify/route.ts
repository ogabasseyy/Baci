import { type NextRequest, NextResponse } from 'next/server';
import { parsePaymentReferenceSnapshotRow } from '@/app/api/payments/verify/guest-payment-reference-snapshot';
import {
  getVerifiedAmount,
  verifyGatewayPayment,
} from '@/app/api/payments/verify/verify-gateway-payment';
import { getSupabaseServiceRoleKey } from '@/env';
import { logger } from '@/lib/logger';
import {
  createPayForMeConfirmProof,
  createPayForMeFailProof,
} from '@/lib/payments/pay-for-me-tx-proof';
import { createAnonClient } from '@/lib/supabase/anon';
import {
  payForMeTokenParamSchema,
  payForMeVerifyQuerySchema,
} from '@/schemas/pay-for-me';

/**
 * GET /api/storefront/pay-for-me/[token]/verify?reference=...
 *
 * Read-only Pay-for-Me payment verification (no service_role): mirrors
 * verifyGuestPaymentReference using pay_for_me_links.token instead of the
 * full-PII order tracking token. Finalization remains on the gateway webhook
 * and privileged wedge sweep.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token: rawToken } = await params;
  const parsedToken = payForMeTokenParamSchema.safeParse(rawToken);
  const parsedQuery = payForMeVerifyQuerySchema.safeParse({
    reference: request.nextUrl.searchParams.get('reference') ?? '',
  });
  if (!parsedToken.success || !parsedQuery.success) {
    return NextResponse.json(
      { error: 'Invalid payment verification parameters' },
      { status: 400 }
    );
  }

  const token = parsedToken.data;
  const reference = parsedQuery.data.reference;
  const anon = createAnonClient();

  const { data: rows, error } = await anon.rpc(
    'get_pay_for_me_payment_reference_snapshot',
    {
      p_token: token,
      p_gateway_reference: reference,
    }
  );
  const row = Array.isArray(rows) ? rows[0] : rows;
  const snapshot =
    !error && row && typeof row === 'object'
      ? parsePaymentReferenceSnapshotRow(row as Record<string, unknown>)
      : null;

  if (!snapshot) {
    return NextResponse.json(
      { error: 'Verification unavailable' },
      { status: 403 }
    );
  }

  const orderNumber =
    snapshot.orderNumber || snapshot.gatewayReference.slice(0, 8).toUpperCase();

  if (snapshot.transactionStatus === 'failed') {
    return NextResponse.json(
      { success: false, status: 'failed', orderNumber },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  if (
    snapshot.transactionStatus === 'completed' &&
    snapshot.orderPaymentStatus === 'paid' &&
    snapshot.inventoryConfirmed
  ) {
    const currency =
      typeof snapshot.currency === 'string'
        ? snapshot.currency.trim().toUpperCase()
        : undefined;
    return NextResponse.json(
      {
        success: true,
        status: 'success',
        orderNumber,
        paymentMethod: snapshot.gateway,
        ...(snapshot.orderTotal !== null
          ? { orderTotal: snapshot.orderTotal }
          : {}),
        ...(currency ? { currency } : {}),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  if (
    snapshot.transactionStatus === 'completed' &&
    snapshot.orderPaymentStatus === 'paid'
  ) {
    return NextResponse.json(
      { success: false, status: 'pending', orderNumber },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  const verification = await verifyGatewayPayment(
    snapshot.gateway,
    snapshot.gatewayReference
  );

  if (!verification.success) {
    logger.warn({
      message: 'Pay for Me payment verification failed',
      reference: snapshot.gatewayReference,
      gateway: snapshot.gateway,
      error: verification.error,
    });
    return NextResponse.json(
      {
        success: false,
        status: 'pending',
        error: verification.error,
        orderNumber,
      },
      { status: 400 }
    );
  }

  if (verification.status !== 'success') {
    if (
      verification.status === 'failed' ||
      verification.status === 'abandoned' ||
      verification.status === 'reversed'
    ) {
      const failProof = createPayForMeFailProof(
        {
          token,
          gatewayReference: snapshot.gatewayReference,
          terminalStatus: verification.status,
        },
        { secret: getSupabaseServiceRoleKey() }
      );
      const { data: retired, error: failError } = await anon.rpc(
        'mark_pay_for_me_payment_failed',
        {
          p_token: token,
          p_gateway_reference: snapshot.gatewayReference,
          p_terminal_status: verification.status,
          p_proof: failProof,
        }
      );
      if (failError || retired !== true) {
        logger.warn({
          message: 'Failed to retire terminal Pay for Me payment attempt',
          reference: snapshot.gatewayReference,
          terminalStatus: verification.status,
          error: failError?.message ?? 'not_retired',
        });
        return NextResponse.json(
          { success: false, status: 'pending', orderNumber },
          { headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      return NextResponse.json(
        {
          success: false,
          status: 'failed',
          providerStatus: verification.status,
          orderNumber,
        },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    return NextResponse.json(
      {
        success: false,
        status: verification.status,
        orderNumber,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  const verifiedAmount = getVerifiedAmount(
    snapshot.gateway,
    verification.gatewayResponse
  );
  if (!verifiedAmount) {
    logger.warn({
      message:
        'Pay for Me gateway verification returned success without a parsable amount',
      gateway: snapshot.gateway,
      reference: snapshot.gatewayReference,
    });
    return NextResponse.json(
      { success: false, status: 'pending', orderNumber },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
  if (Math.abs(verifiedAmount.amount - snapshot.amount) > 0.01) {
    return NextResponse.json(
      { error: 'Payment amount mismatch', code: 'amount_mismatch' },
      { status: 400 }
    );
  }
  if (
    snapshot.currency &&
    verifiedAmount.currency &&
    snapshot.currency.toUpperCase() !== verifiedAmount.currency.toUpperCase()
  ) {
    return NextResponse.json(
      { error: 'Payment currency mismatch', code: 'currency_mismatch' },
      { status: 400 }
    );
  }

  // Flag verified-pending transaction using a short-lived server HMAC proof so
  // direct anon PostgREST callers cannot plant provider confirmation without
  // server-side gateway verification.
  const confirmProof = createPayForMeConfirmProof(
    {
      token,
      gatewayReference: snapshot.gatewayReference,
    },
    { secret: getSupabaseServiceRoleKey() }
  );
  const { error: flagError } = await anon.rpc(
    'flag_pay_for_me_payment_provider_confirmed',
    {
      p_token: token,
      p_gateway_reference: snapshot.gatewayReference,
      p_proof: confirmProof,
    }
  );
  if (flagError) {
    logger.warn({
      message: 'Failed to flag Pay for Me payment provider confirmation',
      reference: snapshot.gatewayReference,
      error: flagError.message,
    });
  }

  return NextResponse.json(
    { success: false, status: 'pending', orderNumber },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
