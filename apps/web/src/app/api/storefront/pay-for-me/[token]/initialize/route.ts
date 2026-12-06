import { customAlphabet } from 'nanoid';
import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { getSupabaseServiceRoleKey } from '@/env';
import { generatePaymentReference as generateJuicywayReference } from '@/lib/juicyway';
import { logger } from '@/lib/logger';
import { initializeTransactionMetadata } from '@/lib/payments/initialize-transaction-metadata';
import { createPayForMeTxProof } from '@/lib/payments/pay-for-me-tx-proof';
import { resolveChargeCurrency } from '@/lib/payments/resolve-charge-currency';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { createClient } from '@/lib/supabase/server';
import {
  payForMeInitializeSchema,
  payForMeTokenParamSchema,
} from '@/schemas/pay-for-me';
import { handlePayForMeDvaInitialization } from './pay-for-me-dva-init';
import {
  buildPayForMeCallbackUrl,
  initializePayForMeKorapay,
  initializePayForMePaystack,
  type PayForMeGatewayResult,
  parsePaymentContext,
} from './pay-for-me-gateway-init';
import {
  initializePayForMeJuicyway,
  PayForMeCryptoAddressPendingError,
  resolvePublicClientIp,
} from './pay-for-me-juicyway-init';

const nanoidUppercase = customAlphabet(
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  12
);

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

    const { data: ctxRows, error: ctxError } = await supabase.rpc(
      'get_pay_for_me_payment_context',
      {
        p_merchant_slug: merchantSlug,
        p_token: parsedToken.data,
      }
    );

    const context = parsePaymentContext(
      Array.isArray(ctxRows) ? ctxRows[0] : ctxRows
    );
    if (ctxError || !context) {
      return errorJson('Payment request not found', 'NOT_FOUND', 404);
    }

    if (context.is_expired) {
      return errorJson('This payment link has expired', 'LINK_EXPIRED', 410);
    }
    const normalizedStatus = context.payment_status.trim().toLowerCase();
    if (
      context.is_cancelled ||
      normalizedStatus === 'paid' ||
      normalizedStatus === 'bnpl_approved' ||
      context.outstanding_balance <= 0
    ) {
      return errorJson(
        'This order is already settled or closed and can no longer be paid',
        'ORDER_NOT_PAYABLE',
        409
      );
    }
    if (context.oxygen_claimed || context.payment_method === 'oxygen') {
      return errorJson(
        'An Oxygen installment plan is already active for this order',
        'OXYGEN_IN_PROGRESS',
        409
      );
    }

    if (
      context.payment_method === 'credit_direct' ||
      context.payment_status === 'bnpl_pending'
    ) {
      return errorJson(
        'A Credit Direct installment application is already in progress for this order.',
        'CREDIT_DIRECT_IN_PROGRESS',
        409
      );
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

    const gateway =
      input.gateway ??
      (context.currency === 'NGN'
        ? context.paystack_enabled && context.paystack_subaccount_code
          ? 'paystack'
          : 'korapay'
        : 'korapay');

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

    const reference =
      gateway === 'juicyway'
        ? generateJuicywayReference('baci')
        : `BAC-${nanoidUppercase()}`;
    const callbackUrl = buildPayForMeCallbackUrl(
      request,
      context.merchant_slug,
      parsedToken.data,
      reference,
      gateway
    );
    const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || 'usebaci.com';
    const proto = process.env.NODE_ENV === 'production' ? 'https' : 'http';
    const notificationUrl = `${proto}://${rootDomain}/api/payments/webhook`;

    let result: PayForMeGatewayResult;
    if (gateway === 'paystack') {
      result = await initializePayForMePaystack({
        context,
        input,
        callbackUrl,
        reference,
      });
    } else if (gateway === 'juicyway') {
      result = await initializePayForMeJuicyway({
        context,
        input,
        callbackUrl,
        reference,
        clientIp: resolvePublicClientIp(request),
      });
    } else {
      result = await initializePayForMeKorapay({
        context,
        input,
        callbackUrl,
        notificationUrl,
        reference,
      });
    }

    const txMetadata = initializeTransactionMetadata({
      gateway,
      cryptoPayment: result.crypto_payment,
    });
    const txProof = createPayForMeTxProof(
      {
        orderId: context.order_id,
        merchantId: context.merchant_id,
        gateway,
        reference: result.reference,
        amount: context.outstanding_balance,
        currency: currencyCheck.currency,
        platformFee: result.platformFee,
        merchantAmount: result.merchantAmount,
        expectedSessionAmount: result.crypto_payment?.expected_session_amount,
        expectedSessionCurrency:
          result.crypto_payment?.expected_session_currency,
      },
      { secret: getSupabaseServiceRoleKey() }
    );

    const { error: txError } = await supabase.rpc(
      'create_pay_for_me_payment_transaction',
      {
        p_merchant_slug: merchantSlug,
        p_token: parsedToken.data,
        p_amount: context.outstanding_balance,
        p_currency: currencyCheck.currency,
        p_gateway: gateway,
        p_reference: result.reference,
        p_platform_fee: result.platformFee,
        p_merchant_amount: result.merchantAmount,
        p_payer_email: input.payer_email,
        p_payer_name: input.payer_name,
        p_session_id: result.sessionId ?? null,
        p_metadata: txMetadata,
        p_server_proof: txProof,
      }
    );

    if (txError) {
      logger.error({
        message: 'Failed to record Pay for Me transaction',
        orderId: context.order_id,
        gateway,
        error: txError.message,
      });
      const isConflict =
        txError.message?.includes('order_not_payable') ||
        txError.message?.includes('oxygen_payment_in_progress') ||
        txError.message?.includes('credit_direct_payment_in_progress');
      return errorJson(
        txError.message?.includes('credit_direct_payment_in_progress')
          ? 'A Credit Direct installment application is already in progress for this order.'
          : 'Failed to initialize payment. Please try again.',
        txError.message?.includes('credit_direct_payment_in_progress')
          ? 'CREDIT_DIRECT_IN_PROGRESS'
          : 'TRANSACTION_CREATE_FAILED',
        isConflict ? 409 : 500
      );
    }

    return NextResponse.json(
      {
        success: true,
        gateway,
        reference: result.reference,
        authorization_url: result.authorization_url,
        checkout_url: result.checkout_url ?? result.authorization_url,
        ...(result.crypto_payment
          ? { crypto_payment: result.crypto_payment }
          : {}),
        ...(result.crypto_address_pending
          ? { crypto_address_pending: true }
          : {}),
        ...(result.sessionId ? { session_id: result.sessionId } : {}),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    if (error instanceof PayForMeCryptoAddressPendingError) {
      return errorJson(error.message, 'CRYPTO_ADDRESS_PENDING', 503);
    }
    logger.error({
      message: 'Unexpected error in Pay for Me initialize',
      error: error instanceof Error ? error.message : error,
    });
    return errorJson(
      error instanceof Error ? error.message : 'Failed to initialize payment',
      'PAYMENT_INIT_ERROR',
      502
    );
  }
}
