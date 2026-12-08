import type { SupabaseClient } from '@supabase/supabase-js';
import {
  certifyUnboundPaystackCustomerFee,
  readPaystackCheckoutCustomerFeeMinor,
} from './paystack-checkout-customer-fee';
import { resolvePaidOrderCheckoutCapture } from './resolve-paid-order-checkout-capture';

export type CertifiedPaystackCaptureOutcome =
  | { status: 'certified'; customerFeeMinor: number }
  | { status: 'retry'; reason: 'unavailable' | 'awaiting_evidence' }
  | { status: 'review'; reason: 'review' | 'unapplied' | 'original_replay' };

/**
 * Settlement classifies a Paystack sale from `subaccount` and `fees_split` and
 * requires certified customer-fee evidence when the receipt carries a surcharge.
 */
export function lacksPaystackSplitEvidence(
  gateway: string,
  gatewayResponse: Record<string, unknown>
): boolean {
  if (gateway !== 'paystack') {
    return false;
  }
  if (
    !('subaccount' in gatewayResponse) ||
    !('fees_split' in gatewayResponse)
  ) {
    return true;
  }
  return (
    readPaystackCheckoutCustomerFeeMinor(gatewayResponse) === 0 &&
    typeof gatewayResponse.requested_amount === 'number' &&
    typeof gatewayResponse.amount === 'number' &&
    gatewayResponse.requested_amount < gatewayResponse.amount &&
    gatewayResponse.fees ===
      gatewayResponse.amount - gatewayResponse.requested_amount
  );
}

/**
 * Resolves bound checkout-amendment surcharge captures first and otherwise
 * certifies eligible unbound order receipts in-place on `gatewayResponse`.
 */
export async function certifyPaystackCheckoutCapture({
  gatewayResponse,
  reference,
  supabase,
}: {
  gatewayResponse: Record<string, unknown>;
  reference: string;
  supabase: SupabaseClient;
}): Promise<CertifiedPaystackCaptureOutcome> {
  if (
    typeof gatewayResponse.requested_amount !== 'number' ||
    gatewayResponse.requested_amount === gatewayResponse.amount
  ) {
    return {
      status: 'certified',
      customerFeeMinor: readPaystackCheckoutCustomerFeeMinor(gatewayResponse),
    };
  }

  const capture = await resolvePaidOrderCheckoutCapture({
    gatewayResponse,
    reference,
    supabase,
  });
  if (capture === 'unavailable' || capture === 'awaiting_evidence') {
    return { status: 'retry', reason: capture };
  }
  if (
    capture === 'review' ||
    capture === 'unapplied' ||
    capture === 'original_replay'
  ) {
    return { status: 'review', reason: capture };
  }
  if (capture === 'untracked') {
    certifyUnboundPaystackCustomerFee(gatewayResponse, reference);
  }
  return {
    status: 'certified',
    customerFeeMinor: readPaystackCheckoutCustomerFeeMinor(gatewayResponse),
  };
}
