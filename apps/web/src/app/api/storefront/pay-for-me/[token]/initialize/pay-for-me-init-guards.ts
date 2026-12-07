import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { verifyGatewayPayment } from '@/app/api/payments/verify/verify-gateway-payment';
import { getSupabaseServiceRoleKey } from '@/env';
import { initializeTransactionMetadata } from '@/lib/payments/initialize-transaction-metadata';
import {
  createPayForMeConfirmProof,
  createPayForMeFailProof,
} from '@/lib/payments/pay-for-me-tx-proof';
import type { PayForMeInitializeInput } from '@/schemas/pay-for-me';
import type {
  PayForMeGatewayResult,
  PayForMePaymentContext,
} from './pay-for-me-gateway-init';

const ABANDONED_RETRY_GRACE_MS = 15 * 60 * 1000;
const UNMATERIALIZED_RESERVATION_GRACE_MS = 2 * 60 * 1000;
const TERMINAL_ORDER_PAYMENT_STATUSES = new Set([
  'paid',
  'bnpl_approved',
  'cancelled',
  'canceled',
  'refunded',
  'failed',
  'abandoned',
  'expired',
  'declined',
  'reversed',
]);

function extractRecoverableCheckoutUrl(
  gateway: 'paystack' | 'korapay',
  gatewayResponse?: Record<string, unknown>
): string | null {
  if (!gatewayResponse) return null;
  const rawUrl =
    typeof gatewayResponse.authorization_url === 'string'
      ? gatewayResponse.authorization_url.trim()
      : typeof gatewayResponse.checkout_url === 'string'
        ? gatewayResponse.checkout_url.trim()
        : '';
  if (/^https:\/\//i.test(rawUrl)) return rawUrl;
  if (gateway === 'paystack') {
    const accessCode =
      typeof gatewayResponse.access_code === 'string'
        ? gatewayResponse.access_code.trim()
        : '';
    if (/^[A-Za-z0-9_-]{6,128}$/.test(accessCode)) {
      return `https://checkout.paystack.com/${encodeURIComponent(accessCode)}`;
    }
  }
  return null;
}

function errorJson(error: string, code: string, status = 400) {
  return NextResponse.json({ error, code }, { status });
}

export function checkPayForMeOrderPlayabilityGuards(
  context: PayForMePaymentContext
): NextResponse | null {
  if (context.is_expired) {
    return errorJson('This payment link has expired', 'LINK_EXPIRED', 410);
  }
  const normalizedStatus = context.payment_status.trim().toLowerCase();
  if (
    context.is_cancelled ||
    TERMINAL_ORDER_PAYMENT_STATUSES.has(normalizedStatus) ||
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
    normalizedStatus === 'bnpl_pending'
  ) {
    return errorJson(
      'A Credit Direct installment application is already in progress for this order.',
      'CREDIT_DIRECT_IN_PROGRESS',
      409
    );
  }
  return null;
}

export async function reconcilePendingCheckoutAttempt(params: {
  supabase: Pick<SupabaseClient, 'rpc'>;
  token: string;
  context: PayForMePaymentContext;
  input: PayForMeInitializeInput;
  gateway: 'paystack' | 'korapay' | 'juicyway';
}): Promise<
  | { kind: 'none' }
  | { kind: 'retired' }
  | { kind: 'respond'; response: NextResponse }
> {
  const pending = params.context.pending_checkout_attempt;
  if (!pending) return { kind: 'none' };

  const createdMs = pending.created_at
    ? Date.parse(pending.created_at)
    : Number.NaN;
  const isStaleAbandoned =
    Number.isFinite(createdMs) &&
    Date.now() - createdMs >= ABANDONED_RETRY_GRACE_MS;

  let resolvedCheckoutUrl = pending.authorization_url;
  const isUnmaterializedStale =
    !resolvedCheckoutUrl &&
    Number.isFinite(createdMs) &&
    Date.now() - createdMs >= UNMATERIALIZED_RESERVATION_GRACE_MS;

  try {
    const verification = await verifyGatewayPayment(
      pending.gateway,
      pending.reference
    );
    if (verification.success && verification.status === 'success') {
      const proof = createPayForMeConfirmProof(
        { token: params.token, gatewayReference: pending.reference },
        { secret: getSupabaseServiceRoleKey() }
      );
      await params.supabase.rpc('flag_pay_for_me_payment_provider_confirmed', {
        p_token: params.token,
        p_gateway_reference: pending.reference,
        p_proof: proof,
      });
      return {
        kind: 'respond',
        response: errorJson(
          'A payment has already been received for this order and is being confirmed.',
          'ORDER_NOT_PAYABLE',
          409
        ),
      };
    }

    if (!resolvedCheckoutUrl && verification.success) {
      resolvedCheckoutUrl = extractRecoverableCheckoutUrl(
        pending.gateway,
        verification.gatewayResponse
      );
    }

    const isUnmaterializedNotFound =
      isUnmaterializedStale &&
      !verification.success &&
      Boolean(
        verification.error &&
          /not found|does not exist|reference.*invalid/i.test(
            verification.error
          )
      );

    // If a server crash left a URL-less reservation (never delivered to any
    // payer browser) and the provider cannot supply a checkout URL after the
    // 2-minute worker-flight grace window, retire the unpaid reservation so
    // the payer is never deadlocked.
    const isUnmaterializedUnrecoverable =
      isUnmaterializedStale &&
      !resolvedCheckoutUrl &&
      verification.success &&
      (verification.status === 'abandoned' ||
        verification.status === 'pending' ||
        verification.status === 'ongoing');

    const canRetire =
      isUnmaterializedNotFound ||
      isUnmaterializedUnrecoverable ||
      (verification.success &&
        (verification.status === 'failed' ||
          verification.status === 'reversed' ||
          (verification.status === 'abandoned' && isStaleAbandoned)));
    if (canRetire) {
      const terminalStatus: 'failed' | 'abandoned' | 'reversed' =
        !verification.success
          ? 'failed'
          : verification.status === 'failed' ||
              verification.status === 'reversed'
            ? verification.status
            : 'abandoned';
      const failProof = createPayForMeFailProof(
        {
          token: params.token,
          gatewayReference: pending.reference,
          terminalStatus,
        },
        { secret: getSupabaseServiceRoleKey() }
      );
      const { data: retired, error: failError } = await params.supabase.rpc(
        'mark_pay_for_me_payment_failed',
        {
          p_token: params.token,
          p_gateway_reference: pending.reference,
          p_terminal_status: terminalStatus,
          p_proof: failProof,
        }
      );
      if (!failError && retired === true) {
        return { kind: 'retired' };
      }
    }
  } catch {
    // Provider verification failed; fall back to resuming same-gateway checkout.
  }

  if (
    params.input.payment_type !== 'dva' &&
    params.gateway === pending.gateway &&
    resolvedCheckoutUrl
  ) {
    return {
      kind: 'respond',
      response: NextResponse.json(
        {
          success: true,
          gateway: pending.gateway,
          reference: pending.reference,
          authorization_url: resolvedCheckoutUrl,
          checkout_url: resolvedCheckoutUrl,
          resumed: true,
        },
        { headers: { 'Cache-Control': 'private, no-store' } }
      ),
    };
  }

  return { kind: 'none' };
}

export function checkPayForMePreProviderGuards(
  context: PayForMePaymentContext,
  input: PayForMeInitializeInput,
  gateway?: 'paystack' | 'korapay' | 'juicyway'
): NextResponse | null {
  const playabilityGuard = checkPayForMeOrderPlayabilityGuards(context);
  if (playabilityGuard) {
    return playabilityGuard;
  }

  if (input.payment_type === 'dva') {
    if (context.pending_crypto_payment) {
      return errorJson(
        'A crypto transfer is already active for this order. Complete it before choosing another payment method.',
        'TRANSFER_INSTRUCTIONS_ACTIVE',
        409
      );
    }
    if (context.has_gateway_attempt && !context.existing_dva) {
      return errorJson(
        'A card payment attempt is already in progress for this order. Complete it instead of generating a bank transfer account.',
        'TRANSFER_INSTRUCTIONS_ACTIVE',
        409
      );
    }
    return null;
  }

  if (context.existing_dva) {
    return errorJson(
      'A bank transfer account is already active for this order. Complete the transfer or wait for it to expire before choosing another payment method.',
      'TRANSFER_INSTRUCTIONS_ACTIVE',
      409
    );
  }

  if (context.pending_crypto_payment) {
    if (gateway === 'juicyway') {
      return NextResponse.json(
        {
          success: true,
          gateway: 'juicyway',
          reference: context.pending_crypto_payment.reference,
          authorization_url: '',
          checkout_url: '',
          crypto_payment: context.pending_crypto_payment,
        },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    return errorJson(
      'A crypto transfer is already active for this order. Complete it before choosing another payment method.',
      'TRANSFER_INSTRUCTIONS_ACTIVE',
      409
    );
  }

  if (gateway === 'juicyway' && context.pending_juicyway_session) {
    return null;
  }

  if (gateway === 'juicyway' && context.has_gateway_attempt) {
    return errorJson(
      'A card payment attempt is already in progress for this order. Complete it instead of starting a crypto transfer.',
      'TRANSFER_INSTRUCTIONS_ACTIVE',
      409
    );
  }

  if (context.has_gateway_attempt) {
    return errorJson(
      'A payment attempt is already in progress for this order. Complete or wait for it to finish before starting a new payment.',
      'PAYMENT_ATTEMPT_IN_PROGRESS',
      409
    );
  }

  return null;
}

export function buildPayForMeTxMetadata(
  gateway: 'paystack' | 'korapay' | 'juicyway',
  cryptoPayment?: PayForMeGatewayResult['crypto_payment'],
  authorizationUrl?: string
): Record<string, unknown> {
  return {
    ...initializeTransactionMetadata({ gateway, cryptoPayment }),
    ...((gateway === 'paystack' || gateway === 'korapay') &&
    authorizationUrl &&
    /^https:\/\//i.test(authorizationUrl)
      ? { pay_for_me_authorization_url: authorizationUrl }
      : {}),
    ...(gateway === 'juicyway' && cryptoPayment
      ? {
          crypto_chain: cryptoPayment.chain,
          crypto_currency: cryptoPayment.currency,
          ...(cryptoPayment.address
            ? {
                crypto_address: cryptoPayment.address,
                crypto_amount: cryptoPayment.crypto_amount,
                crypto_confirmation_time: cryptoPayment.confirmation_time,
              }
            : {}),
        }
      : {}),
  };
}

export function mapPayForMeTxError(message?: string): NextResponse {
  const isTransferActive = message?.includes('transfer_instructions_active');
  const isPaymentAttemptInProgress = message?.includes(
    'payment_attempt_in_progress'
  );
  const isCreditDirect = message?.includes('credit_direct_payment_in_progress');
  const isConflict =
    isTransferActive ||
    isPaymentAttemptInProgress ||
    isCreditDirect ||
    message?.includes('order_not_payable') ||
    message?.includes('oxygen_payment_in_progress');
  return errorJson(
    isTransferActive
      ? 'A bank or crypto transfer is already active for this order. Complete it before starting another payment.'
      : isPaymentAttemptInProgress
        ? 'A payment attempt is already in progress for this order. Complete or wait for it to finish before starting a new payment.'
        : isCreditDirect
          ? 'A Credit Direct installment application is already in progress for this order.'
          : 'Failed to initialize payment. Please try again.',
    isTransferActive
      ? 'TRANSFER_INSTRUCTIONS_ACTIVE'
      : isPaymentAttemptInProgress
        ? 'PAYMENT_ATTEMPT_IN_PROGRESS'
        : isCreditDirect
          ? 'CREDIT_DIRECT_IN_PROGRESS'
          : 'TRANSACTION_CREATE_FAILED',
    isConflict ? 409 : 500
  );
}
