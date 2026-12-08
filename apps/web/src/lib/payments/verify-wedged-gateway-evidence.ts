import { BANK_CARD_OFFER_REFERENCE_PATTERN } from '@baci/shared/constants';
import type { SupabaseClient } from '@supabase/supabase-js';
import { certifyPaystackCheckoutCapture } from '@/lib/payments/certify-paystack-checkout-capture';
import { normalizeCurrencyCode } from '@/lib/payments/normalize-currency-code';
import { normalizePaymentGateway } from '@/lib/payments/normalize-payment-gateway';
import type {
  WedgedCandidate,
  WedgedOrderSweepSummary,
} from '@/lib/payments/reconcile-wedged-gateway-orders.types';
import type {
  GatewayChargeVerification,
  HealableGateway,
} from '@/lib/payments/verify-gateway-charge';

const AMOUNT_TOLERANCE_MAJOR_UNITS = 0.01;

type VerifiedCharge = Extract<GatewayChargeVerification, { ok: true }>;

export type VerifyWedgedGatewayEvidenceResult =
  | { ok: true }
  | {
      ok: false;
      retire?: {
        reason: string;
        resolution:
          | 'paid_order_capture_requires_review'
          | 'amount_mismatch'
          | 'currency_mismatch';
      };
    };

/**
 * Certifies Paystack checkout surcharges and checks amount/currency parity
 * before a wedged capture proceeds to finalization.
 */
export async function verifyWedgedGatewayEvidence({
  candidate,
  summary,
  supabase,
  verification,
}: {
  candidate: Omit<WedgedCandidate, 'gateway' | 'gateway_reference'> & {
    gateway: HealableGateway;
    gateway_reference: string;
  };
  summary: WedgedOrderSweepSummary;
  supabase: SupabaseClient;
  verification: VerifiedCharge;
}): Promise<VerifyWedgedGatewayEvidenceResult> {
  const expectedAmount = Number(candidate.amount) || 0;
  // The bank-offer finalizer re-verifies the exact saved amount and
  // currency and files its own capture review before the row is stamped.
  const isBankOffer =
    candidate.gateway === 'paystack' &&
    BANK_CARD_OFFER_REFERENCE_PATTERN.test(candidate.gateway_reference);
  if (isBankOffer) {
    return { ok: true };
  }

  let verifiedAmount = verification.amount;
  if (candidate.gateway === 'paystack') {
    const capture = await certifyPaystackCheckoutCapture({
      gatewayResponse: verification.response,
      reference: candidate.gateway_reference,
      supabase,
    });
    if (capture.status === 'retry') {
      summary.skipped.push({
        reason: `capture_${capture.reason}`,
        transactionId: candidate.id,
      });
      return { ok: false };
    }
    if (capture.status === 'review') {
      summary.skipped.push({
        reason: 'paid_order_capture_requires_review',
        transactionId: candidate.id,
      });
      return {
        ok: false,
        retire: {
          reason: `Wedge sweep: Paystack capture ${capture.reason} requires reconciliation for ${candidate.gateway_reference}`,
          resolution: 'paid_order_capture_requires_review',
        },
      };
    }
    verifiedAmount =
      (Math.round(verification.amount * 100) - capture.customerFeeMinor) / 100;
  }

  if (
    candidate.gateway !== 'juicyway' &&
    Math.abs(verifiedAmount - expectedAmount) > AMOUNT_TOLERANCE_MAJOR_UNITS
  ) {
    summary.skipped.push({
      reason: 'amount_mismatch',
      transactionId: candidate.id,
    });
    // A real-money discrepancy must stay visible to ops after the row
    // retires from the hourly batch.
    return {
      ok: false,
      retire: {
        reason: `Wedge sweep: gateway verified amount ${verifiedAmount} does not match transaction amount ${expectedAmount} for ${candidate.gateway} reference ${candidate.gateway_reference}`,
        resolution: 'amount_mismatch',
      },
    };
  }

  if (
    normalizePaymentGateway(candidate.gateway) !== 'JUICYWAY' &&
    candidate.currency &&
    verification.currency &&
    normalizeCurrencyCode(candidate.currency) !==
      normalizeCurrencyCode(verification.currency)
  ) {
    summary.skipped.push({
      reason: 'currency_mismatch',
      transactionId: candidate.id,
    });
    return {
      ok: false,
      retire: {
        reason: `Wedge sweep: gateway verified currency ${verification.currency} does not match transaction currency ${candidate.currency} for ${candidate.gateway} reference ${candidate.gateway_reference}`,
        resolution: 'currency_mismatch',
      },
    };
  }

  return { ok: true };
}
