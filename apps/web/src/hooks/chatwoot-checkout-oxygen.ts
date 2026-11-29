import { z } from 'zod';
import { checkOxygenStorefrontAvailability } from '@/components/storefront/ogabassey/pages/checkout/check-oxygen-storefront-availability';
import { isOxygenStorefrontStagingEnabled } from '@/config/oxygen-storefront-staging';
import { createClient } from '@/lib/supabase/client';
import {
  CHATWOOT_CHECKOUT_PLACE_PREFIX,
  type ChatwootCheckoutFailureCode,
  type ChatwootCheckoutPlaceResult,
} from './chatwoot-checkout-result';

export type ChatwootOxygenSessionCheck =
  | { ok: true }
  | { ok: false; code: 'auth_required' | 'payment_unavailable' };

/**
 * Verifies that Oxygen Pay Small Small is available for the merchant (or local
 * staging override) and that the storefront session belongs to the customer
 * email placing the order, returning `auth_required` for guests.
 */
export async function verifyChatwootOxygenCheckoutSession(
  customerEmail: string,
  merchantId?: string
): Promise<ChatwootOxygenSessionCheck> {
  if (!isOxygenStorefrontStagingEnabled()) {
    if (!merchantId) return { ok: false, code: 'payment_unavailable' };
    const available = await checkOxygenStorefrontAvailability(merchantId);
    if (!available) return { ok: false, code: 'payment_unavailable' };
  }
  const {
    data: { user },
    error,
  } = await createClient().auth.getUser();
  if (
    error ||
    !user?.email ||
    user.email.trim().toLowerCase() !== customerEmail.trim().toLowerCase()
  ) {
    return { ok: false, code: 'auth_required' };
  }
  return { ok: true };
}

/**
 * Posts the first-party Oxygen secure-handoff result for a created or replayed
 * order, failing closed if the order ID is not a valid UUID.
 */
export function postChatwootOxygenHandoff(input: {
  orderId: string;
  requestId: string;
  canPost: () => boolean;
  postResult: (result: ChatwootCheckoutPlaceResult) => void;
  fail: (code: ChatwootCheckoutFailureCode) => void;
}): void {
  if (!z.uuid().safeParse(input.orderId).success) {
    input.fail('order_failed');
    return;
  }
  if (input.canPost()) {
    input.postResult({
      requestId: input.requestId,
      status: 'secure_handoff',
      href: `/payments/oxygen/${input.orderId}`,
    });
  }
}

type OxygenPlaceOutcome = Extract<
  ChatwootCheckoutPlaceResult,
  { status: 'secure_handoff' | 'failed' }
>;

function isOxygenPlaceOutcome(value: unknown): value is OxygenPlaceOutcome {
  if (!value || typeof value !== 'object') return false;
  if (!('requestId' in value) || typeof value.requestId !== 'string') {
    return false;
  }
  if (!('status' in value) || typeof value.status !== 'string') {
    return false;
  }
  if (value.status === 'secure_handoff') {
    return 'href' in value && typeof value.href === 'string';
  }
  if (value.status === 'failed') {
    return 'code' in value && typeof value.code === 'string';
  }
  return false;
}

/** Triggers Oxygen card launch or sign-in when an Oxygen place result is emitted. */
export function forwardChatwootOxygenPlaceOutcome(input: {
  prefix: string;
  value: unknown;
  requestId: string;
  openSecureApplication?: (path: string) => void;
  onAuthRequired?: () => void;
}): void {
  if (input.prefix !== CHATWOOT_CHECKOUT_PLACE_PREFIX) return;
  if (!isOxygenPlaceOutcome(input.value)) return;
  const result = input.value;
  if (result.requestId !== input.requestId) return;
  if (
    input.openSecureApplication &&
    result.status === 'secure_handoff' &&
    /^\/payments\/oxygen\/[0-9a-f-]{36}$/i.test(result.href)
  ) {
    input.openSecureApplication(result.href);
  } else if (result.status === 'failed' && result.code === 'auth_required') {
    input.onAuthRequired?.();
  }
}
