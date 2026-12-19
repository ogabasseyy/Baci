import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import {
  certifyPaystackCheckoutCapture,
  lacksPaystackSplitEvidence,
} from '@/lib/payments/certify-paystack-checkout-capture';
import { readPaystackCheckoutCustomerFeeMinor } from '@/lib/payments/paystack-checkout-customer-fee';
import { retireTerminalSideEffectDrain } from '@/lib/payments/retire-terminal-side-effect-drain';
import type { retireWedgeWithReview } from '@/lib/payments/retire-wedge-with-review';
import {
  buildJuicywayVerificationContext,
  type HealableGateway,
  isTerminalGatewayVerificationReason,
  verifyGatewayCharge,
} from '@/lib/payments/verify-gateway-charge';

export type DrainedGatewayResponseResult =
  | { ok: true; gatewayResponse: Record<string, unknown> }
  | {
      ok: false;
      outcome: { action: 'skipped'; reason: string } | { action: 'stop' };
    };

/**
 * Ensures the drained transaction carries complete gateway split and certified
 * Paystack customer-fee evidence, re-verifying against the gateway when needed.
 */
export async function resolveDrainedGatewayResponse({
  deadlineMs,
  fileWedgeReview,
  gateway,
  orderId,
  supabase,
  txn,
}: {
  deadlineMs?: number;
  fileWedgeReview: typeof retireWedgeWithReview;
  gateway: HealableGateway;
  orderId: string;
  supabase: SupabaseClient;
  txn: {
    id: string;
    merchant_id?: string;
    amount?: number | string | null;
    created_at: string;
    gateway_reference: string;
    gateway_response: Record<string, unknown> | null;
    metadata: Record<string, unknown> | null;
  };
}): Promise<DrainedGatewayResponseResult> {
  let gatewayResponse = txn.gateway_response;
  if (
    !gatewayResponse ||
    // Always refresh Kora fees. Cached responses may predate fee capture.
    gateway === 'korapay' ||
    lacksPaystackSplitEvidence(gateway, gatewayResponse)
  ) {
    // Bound the in-flight provider read to the remaining pass share so
    // a hung verification cannot overrun the route budget. Aborts
    // surface as transient-unavailable and retry next run.
    const verifyRemaining =
      deadlineMs === undefined ? undefined : deadlineMs - Date.now();
    if (verifyRemaining !== undefined && verifyRemaining <= 0) {
      logger.info({
        message: 'Stopping paid side-effect drain at pass deadline',
        orderId,
      });
      return { ok: false, outcome: { action: 'stop' } };
    }
    const verifySignal =
      verifyRemaining === undefined
        ? undefined
        : AbortSignal.timeout(verifyRemaining);
    const verification =
      gateway === 'juicyway'
        ? await verifyGatewayCharge(
            gateway,
            txn.gateway_reference,
            buildJuicywayVerificationContext(txn.metadata, txn.created_at),
            verifySignal
          )
        : await verifyGatewayCharge(
            gateway,
            txn.gateway_reference,
            gateway === 'korapay' && txn.merchant_id
              ? {
                  koraOrder: {
                    merchantId: txn.merchant_id,
                    orderId,
                    amount: Number(txn.amount),
                  },
                }
              : undefined,
            verifySignal
          );
    if (
      verification.ok &&
      gateway === 'korapay' &&
      verification.amount !== Number(txn.amount)
    ) {
      return {
        ok: false,
        outcome: { action: 'skipped', reason: 'amount_mismatch' },
      };
    }
    if (!verification.ok) {
      if (isTerminalGatewayVerificationReason(verification.reason)) {
        await retireTerminalSideEffectDrain({
          fileWedgeReview,
          orderId,
          reason: `Paid-order side-effect drain: ${gateway} could not safely confirm reference ${txn.gateway_reference} (${verification.reason}${verification.gatewayStatus ? `: ${verification.gatewayStatus}` : ''}); manual reconciliation required`,
          resolution:
            verification.reason === 'gateway_status_not_success'
              ? 'gateway_verification_negative'
              : verification.reason,
          supabase,
          transaction: {
            gateway,
            gateway_reference: txn.gateway_reference,
            id: txn.id,
            metadata: txn.metadata,
            order_id: orderId,
          },
        });
      }
      return {
        ok: false,
        outcome: { action: 'skipped', reason: verification.reason },
      };
    }
    gatewayResponse = verification.response;
  }

  if (
    gateway === 'paystack' &&
    readPaystackCheckoutCustomerFeeMinor(gatewayResponse) === 0
  ) {
    const capture = await certifyPaystackCheckoutCapture({
      gatewayResponse,
      reference: txn.gateway_reference,
      supabase,
    });
    if (capture.status === 'retry') {
      return {
        ok: false,
        outcome: { action: 'skipped', reason: `capture_${capture.reason}` },
      };
    }
    if (capture.status === 'review') {
      await retireTerminalSideEffectDrain({
        fileWedgeReview,
        orderId,
        reason: `Paid-order side-effect drain: Paystack capture ${capture.reason} requires reconciliation for ${txn.gateway_reference}`,
        resolution: 'paid_order_capture_requires_review',
        supabase,
        transaction: {
          gateway,
          gateway_reference: txn.gateway_reference,
          id: txn.id,
          metadata: txn.metadata,
          order_id: orderId,
        },
      });
      return {
        ok: false,
        outcome: {
          action: 'skipped',
          reason: 'paid_order_capture_requires_review',
        },
      };
    }
  }

  return { ok: true, gatewayResponse };
}
