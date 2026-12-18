import type { SupabaseClient } from '@supabase/supabase-js';
import {
  normalizePaystackMoneyFieldsInPlace,
  normalizePaystackMoneyRecord,
} from './normalize-paystack-money-fields';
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
  const normalized = normalizePaystackMoneyRecord(gatewayResponse);
  if (readPaystackCheckoutCustomerFeeMinor(normalized) > 0) {
    return false;
  }
  const hasMalformedMoneyField =
    (normalized.requested_amount !== undefined &&
      normalized.requested_amount !== null &&
      typeof normalized.requested_amount !== 'number') ||
    (normalized.amount !== undefined &&
      normalized.amount !== null &&
      typeof normalized.amount !== 'number') ||
    (normalized.fees !== undefined &&
      normalized.fees !== null &&
      typeof normalized.fees !== 'number');
  if (hasMalformedMoneyField) {
    return true;
  }
  return (
    typeof normalized.requested_amount === 'number' &&
    typeof normalized.amount === 'number' &&
    normalized.requested_amount < normalized.amount &&
    normalized.fees === normalized.amount - normalized.requested_amount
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
  normalizePaystackMoneyFieldsInPlace(gatewayResponse);

  const hasMalformedAmount =
    (gatewayResponse.requested_amount !== undefined &&
      gatewayResponse.requested_amount !== null &&
      typeof gatewayResponse.requested_amount !== 'number') ||
    (gatewayResponse.amount !== undefined &&
      gatewayResponse.amount !== null &&
      typeof gatewayResponse.amount !== 'number') ||
    (typeof gatewayResponse.requested_amount === 'number' &&
      typeof gatewayResponse.amount !== 'number');
  if (hasMalformedAmount) {
    delete gatewayResponse.baci_paystack_checkout_customer_fee_minor;
    return { status: 'review', reason: 'review' };
  }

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
