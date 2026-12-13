import {
  type OpenOxygenCheckoutOrder,
  type OpenOxygenConflictChoice,
  openOxygenCheckoutOrderSchema,
} from '@baci/shared/oxygen';
import { isOxygenStorefrontStagingEnabled } from '@/config/oxygen-storefront-staging';
import { toast } from '@/hooks/use-toast';
import { createClient } from '@/lib/supabase/client';
import { cancelStaleCheckoutOrder } from '../cancel-stale-checkout-order';
import type { CheckoutOrderSubmissionContext } from './checkout-order-submission-types';

export type { OpenOxygenCheckoutOrder, OpenOxygenConflictChoice };

const OPEN_OXYGEN_CHECK_TIMEOUT_MS = 15_000;
const activeOpenOxygenChecks = new Set<string>();

function attachAbortSignal<T>(
  task: PromiseLike<T>,
  signal: AbortSignal
): PromiseLike<T> {
  if (
    task &&
    typeof task === 'object' &&
    'abortSignal' in task &&
    typeof (task as { abortSignal?: unknown }).abortSignal === 'function'
  ) {
    return (
      task as { abortSignal: (abortSignal: AbortSignal) => PromiseLike<T> }
    ).abortSignal(signal);
  }
  return task;
}

async function withOpenOxygenTimeout<T>(
  run: (signal: AbortSignal) => PromiseLike<T>
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('Open Oxygen check timed out'));
    }, OPEN_OXYGEN_CHECK_TIMEOUT_MS);
    timer.unref?.();
  });
  try {
    return await Promise.race([
      Promise.resolve(run(controller.signal)),
      timeoutPromise,
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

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
    context.processing.releaseSubmission();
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
      const { data, error } = await withOpenOxygenTimeout((signal) =>
        attachAbortSignal(
          supabase.rpc('get_open_oxygen_checkout_order', {
            p_merchant_id: merchantId,
            p_environment: environment,
          }),
          signal
        )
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
