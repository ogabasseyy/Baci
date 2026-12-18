'use client';

import { toast } from '@/hooks/use-toast';
import type { CheckoutOrderSubmissionContext } from './checkout-order-submission-types';

/** Fail closed if a scoped POD/prepaid group has not resolved eligibility yet. */
export function guardScopedCheckoutGroup(
  context: CheckoutOrderSubmissionContext
): boolean {
  if (!context.cart.scopedGroupBlocked) return false;
  toast({
    title: 'Checkout Group Pending',
    description:
      'We are still verifying the items for this checkout group. Return to your cart or try again in a moment.',
    variant: 'destructive',
  });
  context.processing.releaseSubmission();
  context.processing.isOrderInFlightRef.current = false;
  return true;
}

/** Fail closed when a partial shared-cart checkout lacks authoritative server line IDs. */
export async function guardUnresolvedSharedCartSubset(
  context: CheckoutOrderSubmissionContext
): Promise<boolean> {
  if (!context.cart.hasUnresolvedSharedCartSubset) return false;
  await context.cart.refreshSharedCart?.();
  toast({
    title: 'Cart Syncing',
    description:
      'Your selected checkout items are still syncing. Wait a moment and submit again.',
    variant: 'destructive',
  });
  context.processing.releaseSubmission();
  context.processing.isOrderInFlightRef.current = false;
  return true;
}

export const podCheckoutGuards = {
  blockIfScopedGroupUnresolved: guardScopedCheckoutGroup,
  blockIfSharedCartSubsetUnresolved: guardUnresolvedSharedCartSubset,
};
