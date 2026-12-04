import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';

/**
 * Checkout recording is for Ogabassey only, identified by the server-resolved
 * merchant ID and never by a slug or hostname taken from the address.
 *
 * NEXT_PUBLIC_CHECKOUT_REPLAY_ENABLED is the off switch: unset or "true"
 * records, any other value records nothing. Next inlines it at build time, so
 * changing it takes effect only after a redeploy.
 */
export function shouldRecordCheckout(
  merchantId: string | null | undefined,
  setting: string | undefined = process.env.NEXT_PUBLIC_CHECKOUT_REPLAY_ENABLED
): boolean {
  const value = setting?.trim().toLowerCase();
  if (value && value !== 'true') {
    return false;
  }

  return merchantId === OGABASSEY_MERCHANT_ID;
}
