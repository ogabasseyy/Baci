import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { verifyGatewayPayment } from '@/app/api/payments/verify/verify-gateway-payment';
import { getSupabaseServiceRoleKey } from '@/env';
import {
  createPayForMeConfirmProof,
  createPayForMeFailProof,
} from '@/lib/payments/pay-for-me-tx-proof';
import type { PayForMeInitializeInput } from '@/schemas/pay-for-me';
import type { PayForMePaymentContext } from './pay-for-me-context';

const ABANDONED_RETRY_GRACE_MS = 15 * 60 * 1000;
const UNMATERIALIZED_RESERVATION_GRACE_MS = 2 * 60 * 1000;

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
        response: NextResponse.json(
          {
            error:
              'A payment has already been received for this order and is being confirmed.',
            code: 'ORDER_NOT_PAYABLE',
          },
          { status: 409 }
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
    // payer browser) and the provider confirms the session was abandoned with
    // no recoverable checkout URL after the 2-minute worker-flight grace
    // window, retire it so the payer is never deadlocked. Do NOT retire while
    // the provider still reports pending/ongoing (the original worker may
    // still be in flight or the provider session may still be live).
    const isUnmaterializedAbandoned =
      isUnmaterializedStale &&
      !resolvedCheckoutUrl &&
      verification.success &&
      verification.status === 'abandoned';

    const canRetire =
      isUnmaterializedNotFound ||
      isUnmaterializedAbandoned ||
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
