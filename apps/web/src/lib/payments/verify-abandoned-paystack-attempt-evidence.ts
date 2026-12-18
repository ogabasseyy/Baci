import type { SupabaseClient } from '@supabase/supabase-js';
import type { verifyTransaction } from '@/lib/paystack';
import { certifyPaystackCheckoutCapture } from './certify-paystack-checkout-capture';
import { normalizeCurrencyCode } from './normalize-currency-code';

type VerifiedPaystackData = Extract<
  Awaited<ReturnType<typeof verifyTransaction>>,
  { success: true }
>['data'];

export type AbandonedAttemptEvidenceOutcome =
  | { action: 'continue'; mismatchKind: string | null }
  | { action: 'hold'; reason: string };

/**
 * Validates verified Paystack reference, currency, and surcharge-adjusted
 * principal against the stored abandoned attempt.
 */
export async function verifyAbandonedPaystackAttemptEvidence({
  attempt,
  data,
  supabase,
}: {
  attempt: { amount: number; currency: string; gateway_reference: string };
  data: VerifiedPaystackData;
  supabase: SupabaseClient;
}): Promise<AbandonedAttemptEvidenceOutcome> {
  if (data.reference !== attempt.gateway_reference) {
    return { action: 'continue', mismatchKind: 'reference_mismatch' };
  }

  let customerFeeMinor = 0;
  if (data.status === 'success') {
    const capture = await certifyPaystackCheckoutCapture({
      gatewayResponse: data as unknown as Record<string, unknown>,
      reference: attempt.gateway_reference,
      supabase,
    });
    if (capture.status === 'retry') {
      return {
        action: 'hold',
        reason:
          capture.reason === 'unavailable'
            ? 'verification_unavailable'
            : 'capture_evidence_pending',
      };
    }
    if (capture.status === 'review') {
      return {
        action: 'continue',
        mismatchKind: 'paid_order_capture_requires_review',
      };
    }
    customerFeeMinor = capture.customerFeeMinor;
  }

  if (
    !Number.isFinite(Number(attempt.amount)) ||
    Number(attempt.amount) <= 0 ||
    data.amount - customerFeeMinor !==
      Math.round(Number(attempt.amount) * 100) ||
    typeof data.currency !== 'string' ||
    normalizeCurrencyCode(data.currency) !==
      normalizeCurrencyCode(attempt.currency)
  ) {
    return { action: 'continue', mismatchKind: 'payment_evidence_mismatch' };
  }

  return { action: 'continue', mismatchKind: null };
}
