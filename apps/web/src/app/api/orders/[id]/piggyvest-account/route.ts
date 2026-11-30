import type { SupabaseClient } from '@supabase/supabase-js';
import { type NextRequest, NextResponse } from 'next/server';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { getPiggyvestApiConfig } from '@/env';
import { authenticateApiRequest } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { getMerchantForApiRequest } from '@/lib/get-merchant-for-api-request';
import { logger } from '@/lib/logger';
import { PiggyvestApiError } from '@/lib/piggyvest/client';
import { isPiggyvestKilled } from '@/lib/piggyvest/piggyvest-kill-switch';
import { reservePiggyvestDisposableAccount } from '@/lib/piggyvest/wallet-funding';
import { orderIdParamsSchema } from '@/schemas/orders';
import {
  orderAccountStatusResultSchema,
  requestOrderAccountResultSchema,
} from '@/schemas/piggyvest-order-account';

// Store label sent to the provider; the account name reads
// "<registered company>/Ogabassey".
const ACCOUNT_LABEL = 'Ogabassey';
const FORBIDDEN_CODE = '42501';

type RouteContext = { params: Promise<{ id: string }> };

function fail(error: string, code: string, status: number) {
  return NextResponse.json({ error, code }, { status });
}

async function authorize(request: NextRequest, context: RouteContext) {
  const auth = await authenticateApiRequest(request);
  if (auth.error || !auth.user || !auth.supabase) {
    return { response: fail('Unauthorized', 'UNAUTHORIZED', 401) };
  }
  const parsed = orderIdParamsSchema.safeParse(await context.params);
  if (!parsed.success) {
    return { response: fail('Invalid order ID', 'INVALID_ORDER_ID', 400) };
  }
  const merchant = await getMerchantForApiRequest(auth.supabase, auth.user.id);
  if (!merchant || merchant.merchantId !== OGABASSEY_MERCHANT_ID) {
    return { response: fail('Forbidden', 'FORBIDDEN', 403) };
  }
  return { orderId: parsed.data.id, supabase: auth.supabase };
}

export async function POST(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const ctx = await authorize(request, context);
    if (ctx.response) return ctx.response;
    const { valid, response } = await checkCsrfProtection(request);
    if (!valid) return response as NextResponse;
    const { orderId, supabase } = ctx;

    if (isPiggyvestKilled()) {
      return fail(
        'Account numbers are temporarily unavailable',
        'ACCOUNT_NUMBER_PAUSED',
        503
      );
    }

    const { data, error } = await supabase.rpc(
      'request_piggyvest_order_account',
      { p_order_id: orderId }
    );
    if (error) {
      if (error.code === FORBIDDEN_CODE) {
        return fail('Forbidden', 'FORBIDDEN', 403);
      }
      logger.error({
        message: 'Order account request failed',
        errorCode: error.code,
      });
      return fail('Unable to prepare an account number', 'REQUEST_FAILED', 500);
    }
    const result = requestOrderAccountResultSchema.safeParse(data);
    if (!result.success) {
      return fail('Unable to prepare an account number', 'REQUEST_FAILED', 500);
    }
    const outcome = result.data;
    if (outcome.outcome === 'ineligible') {
      if (outcome.reason === 'payment_received') {
        return fail(
          'A payment to an earlier account number for this order has arrived and is being confirmed. Do not send a new number.',
          'ORDER_PAYMENT_RECEIVED',
          409
        );
      }
      if (outcome.reason === 'shipping_funding') {
        return fail(
          'GIG shipping on this order is paid at checkout, so it cannot use a one-time account number. Use the invoice account number instead.',
          'ORDER_SHIPPING_PREPAID',
          400
        );
      }
      return fail(
        'This order cannot take an account number payment',
        'ORDER_NOT_ELIGIBLE',
        400
      );
    }
    if (outcome.outcome === 'active') {
      return NextResponse.json({
        status: 'active',
        account_number: outcome.account_number,
        bank_name: outcome.bank_name,
        account_name: outcome.account_name,
        expires_at: outcome.expires_at,
      });
    }
    if (outcome.outcome === 'pending') {
      return NextResponse.json({ status: 'pending' }, { status: 202 });
    }

    const config = getPiggyvestApiConfig();
    if (!config) {
      await markFailed(supabase, outcome.reference);
      return fail(
        'Account numbers are temporarily unavailable',
        'ACCOUNT_NUMBER_UNAVAILABLE',
        503
      );
    }
    try {
      await reservePiggyvestDisposableAccount(config, {
        walletId: outcome.wallet_id,
        name: ACCOUNT_LABEL,
        expiryMinutes: outcome.expiry_minutes,
        expectedAmountKobo: outcome.amount_kobo,
        reference: outcome.reference,
        paymentPolicy: 'EXACT_ONLY',
      });
    } catch (caught) {
      // Only a definite refusal closes the request: an explicit provider
      // decline, a rejected credential, a relay that sent nothing, or input
      // refused before anything was sent. A network error, or an answer that
      // was not JSON or failed the schema parse, may still be followed by the
      // account webhook, so the request stays open for a late attach.
      if (isDefiniteRefusal(caught))
        await markFailed(supabase, outcome.reference);
      logger.error({
        message: 'Order account reservation rejected',
        code: caught instanceof PiggyvestApiError ? caught.code : 'UNKNOWN',
        providerMessage:
          caught instanceof PiggyvestApiError ? caught.message : undefined,
      });
      return fail(
        'We could not get an account number. Please try again shortly.',
        'ACCOUNT_NUMBER_UNAVAILABLE',
        502
      );
    }
    // A synchronous `ready` answer is treated exactly like `initiated`: the
    // account number is never written from this response. Numbers come only
    // from the signed reserve_virtual_account.success webhook, so a staff
    // session can never put an unverified number on a customer's invoice.
    return NextResponse.json({ status: 'pending' }, { status: 202 });
  } catch (error) {
    logger.error({
      message: 'Order account POST error',
      error: error instanceof Error ? error.message : 'unknown',
    });
    return fail('Unable to prepare an account number', 'REQUEST_FAILED', 500);
  }
}

export async function GET(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const ctx = await authorize(request, context);
    if (ctx.response) return ctx.response;
    const { data, error } = await ctx.supabase.rpc(
      'get_piggyvest_order_account_status',
      { p_order_id: ctx.orderId }
    );
    if (error) {
      if (error.code === FORBIDDEN_CODE) {
        return fail('Forbidden', 'FORBIDDEN', 403);
      }
      return fail('Unable to load the account number', 'STATUS_FAILED', 500);
    }
    const result = orderAccountStatusResultSchema.safeParse(data);
    if (!result.success) {
      return fail('Unable to load the account number', 'STATUS_FAILED', 500);
    }
    return NextResponse.json(result.data);
  } catch (error) {
    logger.error({
      message: 'Order account GET error',
      error: error instanceof Error ? error.message : 'unknown',
    });
    return fail('Unable to load the account number', 'STATUS_FAILED', 500);
  }
}

async function markFailed(supabase: SupabaseClient, reference: string) {
  const { error } = await supabase.rpc('fail_piggyvest_order_account_request', {
    p_reference: reference,
  });
  if (error) {
    logger.error({
      message: 'Could not close a failed order account request',
      errorCode: error.code,
    });
  }
}

function isDefiniteRefusal(caught: unknown): boolean {
  if (!(caught instanceof PiggyvestApiError)) return true;
  return (
    caught.declined ||
    caught.code === 'PIGGYVEST_AUTH_ERROR' ||
    caught.code === 'PIGGYVEST_RELAY_UNAVAILABLE'
  );
}
