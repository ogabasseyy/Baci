import { router } from 'expo-router';
import { Alert } from 'react-native';
import { z } from 'zod';
import { getOxygenMobileProfile } from '@/lib/oxygen-mobile-profile';
import { createStorefrontCustomerApiClient } from '@/lib/storefront-customer-api-client';
import { supabase } from '@/lib/supabase';

const openOxygenCheckoutOrderSchema = z.object({
  orderId: z.uuid(),
  orderNumber: z.string(),
  total: z.coerce.number(),
  currency: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  stage: z.string().nullable().optional(),
  canCancel: z.boolean().optional(),
});

type OpenOxygenCheckoutOrder = z.infer<typeof openOxygenCheckoutOrderSchema>;
type ConflictAction = 'resume' | 'cancel_and_continue' | 'keep';

function promptOpenOxygenChoice(
  openOrder: OpenOxygenCheckoutOrder
): Promise<ConflictAction> {
  return new Promise((resolve) => {
    const buttons = [
      {
        text: 'Resume Existing Order',
        onPress: () => resolve('resume'),
      },
      ...(openOrder.canCancel !== false
        ? [
            {
              text: 'Cancel Previous & Continue',
              style: 'destructive' as const,
              onPress: () => resolve('cancel_and_continue'),
            },
          ]
        : []),
      {
        text: 'Keep Previous',
        style: 'cancel' as const,
        onPress: () => resolve('keep'),
      },
    ];

    Alert.alert(
      'Open Oxygen Order Found',
      `You already have an unpaid Oxygen order (#${openOrder.orderNumber}). Resume it or cancel it before starting a new one.`,
      buttons,
      { cancelable: true, onDismiss: () => resolve('keep') }
    );
  });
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
}: {
  merchantId: string;
  expectedUserId?: string;
}): Promise<boolean> {
  const checkKey = `${merchantId}:${expectedUserId ?? ''}`;
  if (activeMobileOxygenChecks.has(checkKey)) {
    return true;
  }
  activeMobileOxygenChecks.add(checkKey);

  try {
    const environment = getOxygenMobileProfile()?.environment ?? 'production';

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
        Alert.alert(
          'Unable to Verify Existing Orders',
          'Please check your connection and try again before starting a new Oxygen order.'
        );
        return true;
      }
      if (data === null || data === undefined) {
        return false;
      }
      rawData = data;
    } catch {
      Alert.alert(
        'Unable to Verify Existing Orders',
        'Please check your connection and try again before starting a new Oxygen order.'
      );
      return true;
    }

    const parsed = openOxygenCheckoutOrderSchema.safeParse(rawData);
    if (!parsed.success) {
      Alert.alert(
        'Unable to Verify Existing Orders',
        'We could not verify your existing Oxygen order status. Please try again.'
      );
      return true;
    }

    const openOrder = parsed.data;
    const choice = await promptOpenOxygenChoice(openOrder);

    if (choice === 'resume') {
      router.push({
        pathname: '/oxygen-checkout',
        params: { orderId: openOrder.orderId },
      });
      return true;
    }

    if (choice === 'cancel_and_continue') {
      try {
        const apiClient = createStorefrontCustomerApiClient();
        await apiClient.fetchJson({
          method: 'POST',
          path: `/api/storefront/account/orders/${openOrder.orderId}/cancel`,
          body: { reason: 'Superseded by a new checkout order' },
          expectedUserId,
        });
        return false;
      } catch {
        Alert.alert(
          'Could Not Cancel Previous Order',
          'Please resume or cancel your existing Oxygen order before creating a new one.'
        );
        return true;
      }
    }

    return true;
  } finally {
    activeMobileOxygenChecks.delete(checkKey);
  }
}
