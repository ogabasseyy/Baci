import { customAlphabet } from 'nanoid';
import { type NextRequest, NextResponse } from 'next/server';
import { getSupabaseServiceRoleKey } from '@/env';
import { generatePaymentReference as generateJuicywayReference } from '@/lib/juicyway';
import { logger } from '@/lib/logger';
import {
  createPayForMeFailProof,
  createPayForMeTxProof,
} from '@/lib/payments/pay-for-me-tx-proof';
import type { createClient } from '@/lib/supabase/server';
import type { PayForMeInitializeInput } from '@/schemas/pay-for-me';
import {
  buildPayForMeCallbackUrl,
  initializePayForMeKorapay,
  initializePayForMePaystack,
  type PayForMeGatewayResult,
  type PayForMePaymentContext,
} from './pay-for-me-gateway-init';
import {
  buildPayForMeTxMetadata,
  mapPayForMeTxError,
} from './pay-for-me-init-guards';
import {
  initializePayForMeJuicyway,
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

function isDefinitiveClientProviderRejection(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return /\b4(?:00|01|03|04|22)\b/.test(err.message);
}

export async function dispatchPayForMeGateway(params: {
  request: NextRequest;
  supabase: ReturnType<typeof createClient>;
  merchantSlug: string;
  token: string;
  context: PayForMePaymentContext;
  input: PayForMeInitializeInput;
  gateway: 'paystack' | 'korapay' | 'juicyway';
  chargeCurrency: string;
}): Promise<NextResponse> {
  const {
    request,
    supabase,
    merchantSlug,
    token,
    context,
    input,
    gateway,
    chargeCurrency,
  } = params;

  const reference =
    gateway === 'juicyway'
      ? generateJuicywayReference('baci')
      : `BAC-${nanoidUppercase()}`;
  const callbackUrl = buildPayForMeCallbackUrl(
    request,
    context.merchant_slug,
    token,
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
        currency: chargeCurrency,
        platformFee: txResult.platformFee,
        merchantAmount: txResult.merchantAmount,
        expectedSessionAmount: txResult.crypto_payment?.expected_session_amount,
        expectedSessionCurrency:
          txResult.crypto_payment?.expected_session_currency,
      },
      { secret: getSupabaseServiceRoleKey() }
    );
    const { error } = await supabase.rpc(
      'create_pay_for_me_payment_transaction',
      {
        p_merchant_slug: merchantSlug,
        p_token: token,
        p_amount: context.outstanding_balance,
        p_currency: chargeCurrency,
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

  const retireFailedAttempt = async (
    gatewayReference: string,
    terminalStatus: 'failed' | 'abandoned' | 'reversed'
  ) => {
    const failProof = createPayForMeFailProof(
      { token, gatewayReference, terminalStatus },
      { secret: getSupabaseServiceRoleKey() }
    );
    return await supabase.rpc('mark_pay_for_me_payment_failed', {
      p_token: token,
      p_gateway_reference: gatewayReference,
      p_terminal_status: terminalStatus,
      p_proof: failProof,
    });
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
    const earlyTxRef: { error: { message?: string } | null } = { error: null };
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
        await retireFailedAttempt(reservedRef, 'failed');
      }
      throw err;
    }
  };

  let result: PayForMeGatewayResult;
  let persistedJuicywayAddress: string | null = null;
  if (gateway === 'paystack' || gateway === 'korapay') {
    const outcome = await runReservedRedirectGateway((onBeforeProviderCall) =>
      gateway === 'paystack'
        ? initializePayForMePaystack({
            context,
            input,
            callbackUrl,
            reference,
            onBeforeProviderCall,
          })
        : initializePayForMeKorapay({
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
  } else {
    const earlyTxRef: { error: { message?: string } | null } = { error: null };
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
        const { data: retired, error: failError } = await retireFailedAttempt(
          err.reference,
          err.terminalStatus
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
}
