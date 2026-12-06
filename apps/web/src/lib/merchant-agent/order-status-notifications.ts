import { after } from 'next/server';
import { notifyOrderStatusChange } from '@/lib/expo-push';
import { maybeNotifyActivateProtection } from '@/lib/insurance/notify-activate-protection';
import { logger } from '@/lib/logger';
import { shouldDeferShippedNotificationToGigPickup } from '@/lib/shipping/gigl-shipment-pickup-state';
import type { MerchantAgentAuthContext } from './auth-context';

function runAfterResponse(task: () => Promise<void>): void {
  const run = async () => {
    try {
      await task();
    } catch (err) {
      logger.warn({
        message: 'Merchant agent post-transition notification failed',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
  try {
    after(run);
  } catch {
    void run();
  }
}

export function scheduleMerchantAgentOrderNotifications(
  ctx: MerchantAgentAuthContext,
  params: {
    orderId: string;
    orderNumber?: string;
    previousStatus?: string;
    newStatus: string;
  }
): void {
  const { orderId, orderNumber, previousStatus, newStatus } = params;
  if (!newStatus || newStatus === previousStatus) {
    return;
  }

  runAfterResponse(async () => {
    const { data: order } = await ctx.supabase
      .from('orders')
      .select('customer_id, order_number, shipping_provider')
      .eq('id', orderId)
      .eq('merchant_id', ctx.merchantId)
      .maybeSingle();

    const resolvedOrderNumber = order?.order_number ?? orderNumber ?? orderId;

    if (order?.customer_id) {
      const { data: customer } = await ctx.supabase
        .from('customers')
        .select('user_id')
        .eq('id', order.customer_id)
        .maybeSingle();

      const deferToGigPickup = await shouldDeferShippedNotificationToGigPickup(
        ctx.supabase,
        orderId,
        newStatus,
        order.shipping_provider === 'GIGL'
      );

      if (customer?.user_id && !deferToGigPickup) {
        await notifyOrderStatusChange(
          customer.user_id,
          orderId,
          resolvedOrderNumber,
          newStatus
        );
      }
    }

    if (newStatus === 'delivered' || newStatus === 'completed') {
      await maybeNotifyActivateProtection(orderId);
    }
  });
}
