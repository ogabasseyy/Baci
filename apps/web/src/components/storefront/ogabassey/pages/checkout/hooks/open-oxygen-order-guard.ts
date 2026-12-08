import { z } from 'zod';
import { isOxygenStorefrontStagingEnabled } from '@/config/oxygen-storefront-staging';
import { toast } from '@/hooks/use-toast';
import { createClient } from '@/lib/supabase/client';
import { cancelStaleCheckoutOrder } from '../cancel-stale-checkout-order';
import type { CheckoutOrderSubmissionContext } from './checkout-order-submission-types';

const openOxygenCheckoutOrderSchema = z.object({
  orderId: z.uuid(),
  orderNumber: z.string(),
  total: z.coerce.number(),
  currency: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  stage: z.string().nullable().optional(),
  canCancel: z.boolean().optional(),
});

export type OpenOxygenCheckoutOrder = z.infer<
  typeof openOxygenCheckoutOrderSchema
>;

export type OpenOxygenConflictChoice =
  | 'resume'
  | 'cancel_and_continue'
  | 'keep';

const activeOpenOxygenChecks = new Set<string>();

function failClosedOpenOxygenCheck(
  context: CheckoutOrderSubmissionContext,
  description: string
): true {
  toast({
    title: 'Could not verify existing Oxygen orders',
    description,
    variant: 'destructive',
  });
  context.processing.releaseSubmission();
  return true;
}

/**
 * Checks whether the signed-in shopper already has an open pre-shipment unpaid
 * Oxygen order for this merchant (including orders without an `oxygen_workflows`
 * row yet). When a conflict exists and differs from the order already being
 * resumed/created, prompts the shopper to resume, cancel the older one, or keep
 * it. Fails closed on RPC/parse errors and suppresses concurrent checks.
 * Returns `true` if checkout submission must pause/redirect.
 */
export async function checkOpenOxygenOrderConflict(
  context: CheckoutOrderSubmissionContext,
  merchantId: string
): Promise<boolean> {
  if (activeOpenOxygenChecks.has(merchantId)) {
    return true;
  }
  activeOpenOxygenChecks.add(merchantId);

  try {
    const supabase = createClient();
    const environment = isOxygenStorefrontStagingEnabled()
      ? 'staging'
      : 'production';

    let rawData: unknown = null;
    try {
      const { data, error } = await supabase.rpc(
        'get_open_oxygen_checkout_order',
        {
          p_merchant_id: merchantId,
          p_environment: environment,
        }
      );
      if (error) {
        return failClosedOpenOxygenCheck(
          context,
          'Please refresh and try again before starting a new Oxygen order.'
        );
      }
      if (data === null || data === undefined) {
        return false;
      }
      rawData = data;
    } catch {
      return failClosedOpenOxygenCheck(
        context,
        'Please refresh and try again before starting a new Oxygen order.'
      );
    }

    const parsed = openOxygenCheckoutOrderSchema.safeParse(rawData);
    if (!parsed.success) {
      return failClosedOpenOxygenCheck(
        context,
        'Could not verify your existing Oxygen order status. Please refresh and try again.'
      );
    }

    const openOrder = parsed.data;
    if (
      openOrder.orderId === context.resumed?.order?.id ||
      openOrder.orderId === context.order.pending?.orderId
    ) {
      return false;
    }

    const resolver = context.payment.openOxygenConflictResolver;
    const choice: OpenOxygenConflictChoice = resolver
      ? await resolver(openOrder)
      : 'resume';

    if (choice === 'resume') {
      context.navigation.pushSuccessRoute(
        context.navigation.getHref(
          `/checkout?oxygenOrderId=${encodeURIComponent(openOrder.orderId)}`
        )
      );
      context.processing.releaseSubmission();
      return true;
    }

    if (choice === 'cancel_and_continue') {
      const cancelResult = await cancelStaleCheckoutOrder({
        isAuthenticated: true,
        orderId: openOrder.orderId,
        reason: 'Superseded by a new checkout order',
        merchantId,
      });
      if (cancelResult === 'cancelled' || cancelResult === 'gone') {
        return false;
      }
      toast({
        title: 'Could not cancel previous Oxygen order',
        description:
          'Please resume or cancel your existing Oxygen order before starting a new one.',
        variant: 'destructive',
      });
      context.processing.releaseSubmission();
      return true;
    }

    context.processing.releaseSubmission();
    return true;
  } finally {
    activeOpenOxygenChecks.delete(merchantId);
  }
}
