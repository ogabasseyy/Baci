import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

/** Failures after which a still-failing request is held for a person. */
export const MAX_CONFIRM_ATTEMPTS = 10;
const MAX_BACKOFF_MINUTES = 60;

/** A failure that no retry can cure: the request goes to review at once. */
export class TerminalConfirmError extends Error {}

// create_payment_transaction refusals that depend only on the order and the
// received amount, which a retry cannot change.
const TERMINAL_TRANSACTION_ERRORS = new Set([
  'order_not_found',
  'merchant_mismatch',
  'amount_invalid',
  'amount_exceeds_total',
  'email_mismatch',
  'reference_in_use',
]);

export function isTerminalTransactionError(message: unknown): boolean {
  return (
    typeof message === 'string' &&
    TERMINAL_TRANSACTION_ERRORS.has(message.trim())
  );
}

/** REDVAULT capture refusals are deterministic for the order. */
export function isTerminalCaptureHoldError(error: unknown): boolean {
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : '';
  return message.startsWith('redvault_');
}

/** 1, 2, 4 ... capped at an hour, by the number of failures so far. */
export function backoffMinutes(failures: number): number {
  return Math.min(2 ** Math.max(failures - 1, 0), MAX_BACKOFF_MINUTES);
}

/**
 * Records one failed confirmation pass. The request leaves the due window for
 * an exponentially growing delay, so persistent failures cannot starve newer
 * payments; at the cap it moves to 'review' (a trigger files the
 * reconciliation review). Returns what happened to the request.
 */
export async function recordConfirmFailure(
  supabase: SupabaseClient,
  request: { id: string; attempts: number },
  reason: string,
  now: Date = new Date()
): Promise<'retry' | 'review'> {
  const attempts = request.attempts + 1;
  const review = attempts >= MAX_CONFIRM_ATTEMPTS;
  const { error } = await supabase
    .from('piggyvest_order_account_requests')
    .update({
      attempts,
      last_error: reason.slice(0, 200),
      next_attempt_at: new Date(
        now.getTime() + backoffMinutes(attempts) * 60_000
      ).toISOString(),
      updated_at: now.toISOString(),
      ...(review && { status: 'review' }),
    })
    .eq('id', request.id)
    .eq('status', 'received');
  if (error) throw new Error('PIGGYVEST_ORDER_CONFIRM_RETRY_RECORD_FAILED');
  return review ? 'review' : 'retry';
}

/**
 * A GIGL order whose shipping the customer prepays at checkout can only be
 * booked once Baci retains the tariff from the payment. A PiggyVest transfer
 * lands wholly in the merchant's wallet, so such an order goes to a person
 * instead of being marked paid with a shipment that cannot be booked. The
 * staff request refuses these orders; this covers a funding change after the
 * account was issued.
 */
export function needsRetainedGiglShipping(order: {
  shipping_provider?: unknown;
  shipping_funding_source?: unknown;
  shipping_platform_retained_amount?: unknown;
}): boolean {
  const retained = Number(order.shipping_platform_retained_amount ?? 0);
  return (
    String(order.shipping_provider ?? '')
      .trim()
      .toUpperCase() === 'GIGL' &&
    order.shipping_funding_source === 'customer_checkout' &&
    Number.isFinite(retained) &&
    retained > 0
  );
}
