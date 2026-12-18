import {
  type OpenOxygenCheckoutOrder,
  type OpenOxygenConflictChoice,
  openOxygenCheckoutOrderSchema,
} from '@baci/shared/oxygen';
import { router } from 'expo-router';
import { Alert } from 'react-native';
import { getOxygenMobileProfile } from '@/lib/oxygen-mobile-profile';
import { createStorefrontCustomerApiClient } from '@/lib/storefront-customer-api-client';
import { supabase } from '@/lib/supabase';

const OPEN_OXYGEN_CHECK_TIMEOUT_MS = 15_000;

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

async function withRpcDeadline<T>(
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

export type OpenOxygenConflictPrompt = (
  openOrder: OpenOxygenCheckoutOrder
) => Promise<OpenOxygenConflictChoice>;

function promptOpenOxygenChoice(
  openOrder: OpenOxygenCheckoutOrder,
  promptChoice?: OpenOxygenConflictPrompt
): Promise<OpenOxygenConflictChoice> {
  if (!promptChoice) {
    throw new Error('Open Oxygen conflict prompt handler is required');
  }
  return promptChoice(openOrder);
}

const activeMobileOxygenChecks = new Set<string>();

/**
 * Checks whether the signed-in mobile customer already has an open
 * pre-shipment unpaid Oxygen order for this merchant (including orders without
 * an `oxygen_workflows` row yet). Fails closed on RPC/parse errors and blocks
 * overlapping conflict checks. Returns `true` when submission should be halted
 * (resumed existing order, kept existing, verification failed, or cancellation failed).
 */
export async function blockIfOpenOxygenOrderConflict({
  merchantId,
  expectedUserId,
  promptChoice,
}: {
  merchantId: string;
  expectedUserId?: string;
  promptChoice?: OpenOxygenConflictPrompt;
}): Promise<boolean> {
  const checkKey = `${merchantId}:${expectedUserId ?? ''}`;
  if (activeMobileOxygenChecks.has(checkKey)) {
    return true;
  }
  activeMobileOxygenChecks.add(checkKey);

  try {
    const environment = getOxygenMobileProfile()?.environment ?? 'production';

    // The RPC returns only the newest order. Recheck once under the same
    // submission lock. A cancellation choice never applies to a second order.
    async function check(previous?: OpenOxygenCheckoutOrder): Promise<boolean> {
      const unavailable = previous
        ? `Order #${previous.orderNumber} is closed. We could not check for other open orders. Check your orders before trying again.`
        : 'Please check your connection and try again before starting a new Oxygen order.';
      let rawData: unknown = null;
      try {
        const { data, error } = await withRpcDeadline((signal) =>
          attachAbortSignal(
            supabase.rpc('get_open_oxygen_checkout_order', {
              p_merchant_id: merchantId,
              p_environment: environment,
            }),
            signal
          )
        );
        if (error) {
          Alert.alert('Unable to Verify Existing Orders', unavailable);
          return true;
        }
        if (data === null) return false;
        rawData = data;
      } catch {
        Alert.alert('Unable to Verify Existing Orders', unavailable);
        return true;
      }
      const parsed = openOxygenCheckoutOrderSchema.safeParse(rawData);
      if (!parsed.success) {
        Alert.alert('Unable to Verify Existing Orders', unavailable);
        return true;
      }

      if (previous?.orderId === parsed.data.orderId) {
        Alert.alert(
          'Check your orders',
          'The previous order still appears open. Check your orders before trying again.'
        );
        return true;
      }
      const openOrder = previous
        ? {
            ...parsed.data,
            canCancel: false,
            previousOrderNumber: previous.orderNumber,
          }
        : parsed.data;
      let choice: OpenOxygenConflictChoice;
      try {
        choice = await promptOpenOxygenChoice(openOrder, promptChoice);
      } catch {
        Alert.alert(
          'Open Oxygen Order Found',
          `You already have an unpaid Oxygen order (#${openOrder.orderNumber}). Please resume or cancel it in your orders before starting a new one.`
        );
        return true;
      }

      if (choice === 'resume') {
        router.push({
          pathname: '/oxygen-checkout',
          params: { orderId: openOrder.orderId },
        });
        return true;
      }

      if (
        choice === 'cancel_and_continue' &&
        openOrder.canCancel !== false &&
        !previous
      ) {
        try {
          const apiClient = createStorefrontCustomerApiClient();
          await apiClient.fetchJson({
            method: 'POST',
            path: `/api/storefront/account/orders/${openOrder.orderId}/cancel`,
            body: { reason: 'Superseded by a new checkout order' },
            expectedUserId,
            timeoutMs: OPEN_OXYGEN_CHECK_TIMEOUT_MS,
          });
          return check(openOrder);
        } catch {
          Alert.alert(
            'Could Not Cancel Previous Order',
            'Please resume or cancel your existing Oxygen order before creating a new one.'
          );
          return true;
        }
      }

      return true;
    }
    return await check();
  } finally {
    activeMobileOxygenChecks.delete(checkKey);
  }
}
