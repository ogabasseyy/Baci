import { z } from 'zod';
import { checkOxygenStorefrontAvailability } from '@/components/storefront/ogabassey/pages/checkout/check-oxygen-storefront-availability';
import { isOxygenStorefrontStagingEnabled } from '@/config/oxygen-storefront-staging';
import { createClient } from '@/lib/supabase/client';
import type {
  ChatwootCheckoutFailureCode,
  ChatwootCheckoutPlaceResult,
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
