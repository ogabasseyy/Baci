import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { getSupabaseServiceRoleKey } from '@/env';
import { checkCsrfProtection } from '@/lib/csrf';
import { logger } from '@/lib/logger';
import { createPayForMeContextProof } from '@/lib/payments/pay-for-me-context-proof';
import { resolveChargeCurrency } from '@/lib/payments/resolve-charge-currency';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { createClient } from '@/lib/supabase/server';
import {
  payForMeInitializeSchema,
  payForMeTokenParamSchema,
} from '@/schemas/pay-for-me';
import { handlePayForMeDvaInitialization } from './pay-for-me-dva-init';
import { dispatchPayForMeGateway } from './pay-for-me-gateway-dispatch';
import { parsePaymentContext } from './pay-for-me-gateway-init';
import { resolveDefaultPayForMeGateway } from './pay-for-me-gateway-resolution';
import {
  checkPayForMeOrderPlayabilityGuards,
  checkPayForMePreProviderGuards,
  reconcilePendingCheckoutAttempt,
} from './pay-for-me-init-guards';
import { PayForMeCryptoAddressPendingError } from './pay-for-me-juicyway-init';

function errorJson(error: string, code: string, status = 400) {
  return NextResponse.json({ error, code }, { status });
}

/**
 * POST /api/storefront/pay-for-me/[token]/initialize
 *
 * Initializes Pay in Full (Paystack Card/Apple Pay/Google Pay, Paystack DVA
 * Bank Transfer, Korapay, or Juicyway Crypto) for a third-party payer using
 * the normal caller Supabase client + HMAC-attested RPCs (no service_role).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const csrf = await checkCsrfProtection(request);
    if (!csrf.valid) {
      return errorJson(
        csrf.response ? 'Invalid CSRF token' : 'CSRF validation failed',
        'CSRF_VALIDATION_FAILED',
        403
      );
    }

    const { token: rawToken } = await params;
    const parsedToken = payForMeTokenParamSchema.safeParse(rawToken);
    if (!parsedToken.success) {
      return errorJson('Payment request not found', 'NOT_FOUND', 404);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return errorJson('Invalid JSON body', 'INVALID_JSON', 400);
    }

    const parsed = payForMeInitializeSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return errorJson(
        issue?.message || 'Invalid payment request details',
        'VALIDATION_ERROR',
        400
      );
    }

    const input = parsed.data;
    const merchantSlug =
      (await getCurrentSlugForAlias(input.merchant_slug)) ??
      input.merchant_slug;
    const cookieStore = await cookies();
    const supabase = createClient(cookieStore);

    const contextProof = createPayForMeContextProof(
      { merchantSlug, token: parsedToken.data },
      { secret: getSupabaseServiceRoleKey() }
    );
    const { data: ctxRows, error: ctxError } = await supabase.rpc(
      'get_pay_for_me_payment_context',
      {
        p_merchant_slug: merchantSlug,
        p_token: parsedToken.data,
        p_server_proof: contextProof,
      }
    );

    const context = parsePaymentContext(
      Array.isArray(ctxRows) ? ctxRows[0] : ctxRows
    );
    if (ctxError || !context) {
      return errorJson('Payment request not found', 'NOT_FOUND', 404);
    }

    const isExpiredDvaRecovery =
      context.is_expired &&
      input.payment_type === 'dva' &&
      (!input.gateway || input.gateway === 'paystack') &&
      (Boolean(context.existing_dva) ||
        Boolean(context.has_dva_provisioning_fence));

    const playabilityGuard = checkPayForMeOrderPlayabilityGuards(context, {
      allowExpiredDvaRecovery: isExpiredDvaRecovery,
    });
    if (playabilityGuard) {
      return playabilityGuard;
    }

    const gateway =
      input.payment_type === 'dva'
        ? (input.gateway ?? 'paystack')
        : (input.gateway ?? resolveDefaultPayForMeGateway(context));
    if (!gateway) {
      return errorJson(
        'No full-payment method is available for this order.',
        'NO_AVAILABLE_RAIL',
        400
      );
    }

    const reconciled = await reconcilePendingCheckoutAttempt({
      supabase,
      token: parsedToken.data,
      context,
      input,
      gateway,
    });
    if (reconciled.kind === 'respond') {
      return reconciled.response;
    }
    if (reconciled.kind === 'retired') {
      context.has_gateway_attempt = false;
      context.pending_checkout_attempt = null;
    }

    const guardResponse = checkPayForMePreProviderGuards(
      context,
      input,
      gateway
    );
    if (guardResponse) {
      return guardResponse;
    }

    if (input.payment_type === 'dva') {
      return await handlePayForMeDvaInitialization({
        supabase,
        merchantSlug,
        token: parsedToken.data,
        context,
        input,
      });
    }

    const currencyCheck = resolveChargeCurrency({
      orderCurrency: context.currency,
      clientCurrency: undefined,
      gateway,
    });
    if (!currencyCheck.ok) {
      return errorJson(currencyCheck.error, currencyCheck.code, 400);
    }

    if (gateway === 'paystack' && !context.paystack_enabled) {
      return errorJson('Paystack is not enabled', 'GATEWAY_DISABLED', 400);
    }
    if (gateway === 'korapay' && !context.korapay_enabled) {
      return errorJson('Korapay is not enabled', 'GATEWAY_DISABLED', 400);
    }
    if (gateway === 'juicyway' && !context.juicyway_enabled) {
      return errorJson(
        'Crypto payment is not enabled',
        'GATEWAY_DISABLED',
        400
      );
    }

    return await dispatchPayForMeGateway({
      request,
      supabase,
      merchantSlug,
      token: parsedToken.data,
      context,
      input,
      gateway,
      chargeCurrency: currencyCheck.currency,
    });
  } catch (error) {
    if (error instanceof PayForMeCryptoAddressPendingError) {
      return errorJson(error.message, 'CRYPTO_ADDRESS_PENDING', 503);
    }
    logger.error({
      message: 'Unexpected error in Pay for Me initialize',
      error: error instanceof Error ? error.message : error,
    });
    return errorJson(
      'Failed to initialize payment. Please try again.',
      'PAYMENT_INIT_ERROR',
      502
    );
  }
}
