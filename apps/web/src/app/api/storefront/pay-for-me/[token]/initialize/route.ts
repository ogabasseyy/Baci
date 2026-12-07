import { customAlphabet } from 'nanoid';
import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { getSupabaseServiceRoleKey } from '@/env';
import { checkCsrfProtection } from '@/lib/csrf';
import { generatePaymentReference as generateJuicywayReference } from '@/lib/juicyway';
import { logger } from '@/lib/logger';
import {
  createPayForMeFailProof,
  createPayForMeTxProof,
} from '@/lib/payments/pay-for-me-tx-proof';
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
  buildPayForMeTxMetadata,
  checkPayForMeOrderPlayabilityGuards,
  checkPayForMePreProviderGuards,
  mapPayForMeTxError,
  reconcilePendingCheckoutAttempt,
} from './pay-for-me-init-guards';
import {
  initializePayForMeJuicyway,
  PayForMeCryptoAddressPendingError,
  PayForMeCryptoSessionFailedError,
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

    const gateway =
      input.gateway ??
      (context.currency === 'NGN'
        ? context.paystack_enabled && context.paystack_subaccount_code
          ? 'paystack'
          : 'korapay'
        : 'korapay');

    const playabilityGuard = checkPayForMeOrderPlayabilityGuards(context);
    if (playabilityGuard) {
      return playabilityGuard;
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

    const persistPayForMeTransaction = async (
      txResult: PayForMeGatewayResult
    ): Promise<{ message?: string } | null> => {
      const txMetadata = buildPayForMeTxMetadata(
        gateway,
        txResult.crypto_payment,
        txResult.checkout_url ?? txResult.authorization_url
      );
      const txProof = createPayForMeTxProof(
        {
          orderId: context.order_id,
          merchantId: context.merchant_id,
          gateway,
          reference: txResult.reference,
          amount: context.outstanding_balance,
          currency: currencyCheck.currency,
          platformFee: txResult.platformFee,
          merchantAmount: txResult.merchantAmount,
          expectedSessionAmount:
            txResult.crypto_payment?.expected_session_amount,
          expectedSessionCurrency:
            txResult.crypto_payment?.expected_session_currency,
        },
        { secret: getSupabaseServiceRoleKey() }
      );
      const { error } = await supabase.rpc(
        'create_pay_for_me_payment_transaction',
        {
          p_merchant_slug: merchantSlug,
          p_token: parsedToken.data,
          p_amount: context.outstanding_balance,
          p_currency: currencyCheck.currency,
          p_gateway: gateway,
          p_reference: txResult.reference,
          p_platform_fee: txResult.platformFee,
          p_merchant_amount: txResult.merchantAmount,
          p_payer_email: input.payer_email,
          p_payer_name: input.payer_name,
          p_session_id: txResult.sessionId ?? null,
          p_metadata: txMetadata,
          p_server_proof: txProof,
        }
      );
      return error;
    };

    const isDefinitiveClientProviderRejection = (err: unknown): boolean => {
      if (!(err instanceof Error)) return false;
      return /\b4(?:00|01|03|04|22)\b/.test(err.message);
    };

    const runReservedRedirectGateway = async (
      invoke: (
        onBeforeProviderCall: (reservation: {
          reference: string;
          platformFee: number;
          merchantAmount: number;
        }) => Promise<void>
      ) => Promise<PayForMeGatewayResult>
    ): Promise<
      | { ok: true; result: PayForMeGatewayResult }
      | { ok: false; response: NextResponse }
    > => {
      const earlyTxRef: { error: { message?: string } | null } = {
        error: null,
      };
      let reservedRef: string | null = null;
      try {
        const gwResult = await invoke(async (reservation) => {
          const err = await persistPayForMeTransaction({
            authorization_url: '',
            reference: reservation.reference,
            platformFee: reservation.platformFee,
            merchantAmount: reservation.merchantAmount,
          });
          if (err) {
            earlyTxRef.error = err;
            throw new Error(err.message || 'early_tx_error');
          }
          reservedRef = reservation.reference;
        });
        return { ok: true, result: gwResult };
      } catch (err) {
        if (earlyTxRef.error) {
          logger.error({
            message: 'Failed to reserve Pay for Me checkout transaction',
            orderId: context.order_id,
            gateway,
            error: earlyTxRef.error.message,
          });
          return {
            ok: false,
            response: mapPayForMeTxError(earlyTxRef.error.message),
          };
        }
        if (reservedRef && isDefinitiveClientProviderRejection(err)) {
          const failProof = createPayForMeFailProof(
            {
              token: parsedToken.data,
              gatewayReference: reservedRef,
              terminalStatus: 'failed',
            },
            { secret: getSupabaseServiceRoleKey() }
          );
          await supabase.rpc('mark_pay_for_me_payment_failed', {
            p_token: parsedToken.data,
            p_gateway_reference: reservedRef,
            p_terminal_status: 'failed',
            p_proof: failProof,
          });
        }
        throw err;
      }
    };

    let result: PayForMeGatewayResult;
    let persistedJuicywayAddress: string | null = null;
    if (gateway === 'paystack') {
      const outcome = await runReservedRedirectGateway((onBeforeProviderCall) =>
        initializePayForMePaystack({
          context,
          input,
          callbackUrl,
          reference,
          onBeforeProviderCall,
        })
      );
      if (!outcome.ok) return outcome.response;
      result = outcome.result;
    } else if (gateway === 'juicyway') {
      const earlyTxRef: { error: { message?: string } | null } = {
        error: null,
      };
      try {
        result = await initializePayForMeJuicyway({
          context,
          input,
          callbackUrl,
          reference,
          clientIp: resolvePublicClientIp(request),
          onSessionCaptured: async (capturedResult) => {
            const err = await persistPayForMeTransaction(capturedResult);
            if (err) {
              earlyTxRef.error = err;
              throw new Error(err.message || 'early_tx_error');
            }
            if (capturedResult.crypto_payment?.address) {
              persistedJuicywayAddress = capturedResult.crypto_payment.address;
            }
          },
        });
      } catch (err) {
        if (err instanceof PayForMeCryptoSessionFailedError) {
          const failProof = createPayForMeFailProof(
            {
              token: parsedToken.data,
              gatewayReference: err.reference,
              terminalStatus: err.terminalStatus,
            },
            { secret: getSupabaseServiceRoleKey() }
          );
          const { data: retired, error: failError } = await supabase.rpc(
            'mark_pay_for_me_payment_failed',
            {
              p_token: parsedToken.data,
              p_gateway_reference: err.reference,
              p_terminal_status: err.terminalStatus,
              p_proof: failProof,
            }
          );
          if (!failError && retired === true) {
            return errorJson(err.message, 'CRYPTO_SESSION_FAILED', 409);
          }
          return errorJson(
            'Crypto wallet address is taking longer than expected. Please try again or choose another payment method.',
            'CRYPTO_ADDRESS_PENDING',
            503
          );
        }
        if (earlyTxRef.error) {
          logger.error({
            message: 'Failed to record pending Juicyway Pay for Me session',
            orderId: context.order_id,
            gateway,
            error: earlyTxRef.error.message,
          });
          return mapPayForMeTxError(earlyTxRef.error.message);
        }
        throw err;
      }
    } else {
      const outcome = await runReservedRedirectGateway((onBeforeProviderCall) =>
        initializePayForMeKorapay({
          context,
          input,
          callbackUrl,
          notificationUrl,
          reference,
          onBeforeProviderCall,
        })
      );
      if (!outcome.ok) return outcome.response;
      result = outcome.result;
    }

    const alreadyPersisted =
      gateway === 'juicyway' &&
      Boolean(persistedJuicywayAddress) &&
      persistedJuicywayAddress === result.crypto_payment?.address;
    const txError = alreadyPersisted
      ? null
      : await persistPayForMeTransaction(result);

    if (txError) {
      logger.error({
        message: 'Failed to record Pay for Me transaction',
        orderId: context.order_id,
        gateway,
        error: txError.message,
      });
      return mapPayForMeTxError(txError.message);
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
