import { after } from 'next/server';
import { getExpoAccessToken } from '@/env';
import { notifyCustomerWithStore } from '@/lib/expo-push-core';
import { createLazyExpoGetter } from '@/lib/expo-push-lazy-client';
import { activateProtectionMessage } from '@/lib/expo-push-messages';
import type { PushDelivery } from '@/lib/expo-push-types';
import { logger } from '@/lib/logger';
import type { PushTokenRow } from '@/lib/push-store';
import { shouldDeferShippedNotificationToGigPickup } from '@/lib/shipping/gigl-shipment-pickup-state';
import type { MerchantAgentAuthContext } from './auth-context';

const getExpo = createLazyExpoGetter(() => getExpoAccessToken());

const STATUS_TITLES: Record<string, string> = {
  confirmed: '✅ Order Confirmed!',
  processing: '📦 Order Being Prepared',
  shipped: '🚚 Order Shipped!',
  out_for_delivery: '🛵 Out for Delivery!',
  delivered: '🎉 Order Delivered!',
  cancelled: '❌ Order Cancelled',
  refunded: '💰 Refund Processed',
};

function getOrderStatusBody(orderNumber: string, status: string): string {
  switch (status) {
    case 'confirmed':
      return `Your order #${orderNumber} has been confirmed and is being processed.`;
    case 'processing':
      return `Your order #${orderNumber} is being prepared for shipping.`;
    case 'shipped':
      return `Great news! Your order #${orderNumber} has been shipped.`;
    case 'out_for_delivery':
      return `Your order #${orderNumber} is out for delivery. Get ready!`;
    case 'delivered':
      return `Your order #${orderNumber} has been delivered. Enjoy!`;
    case 'cancelled':
      return `Your order #${orderNumber} has been cancelled.`;
    case 'refunded':
      return `A refund has been processed for order #${orderNumber}.`;
    default:
      return `Your order #${orderNumber} status has been updated to ${status}.`;
  }
}

function createMerchantAgentOrderPushDelivery(
  ctx: MerchantAgentAuthContext,
  orderId: string
): PushDelivery {
  return {
    getExpo,
    fetchMerchantTokens: async () => ({ data: [], error: null }),
    fetchCustomerTokens: async () => {
      const { data, error } = await ctx.supabase.rpc(
        'merchant_agent_fetch_order_customer_push_tokens',
        {
          p_merchant_id: ctx.merchantId,
          p_order_id: orderId,
        }
      );
      return {
        data: Array.isArray(data) ? (data as PushTokenRow[]) : [],
        error: error ? { message: error.message } : null,
      };
    },
    deactivateTokens: async (reason, tokens) => {
      const { error } = await ctx.supabase.rpc(
        'merchant_agent_deactivate_order_push_tokens',
        {
          p_merchant_id: ctx.merchantId,
          p_order_id: orderId,
          p_reason: reason,
          p_tokens: tokens,
        }
      );
      return { error: error ? { message: error.message } : null };
    },
    insertTickets: async () => ({ error: null }),
    insertAttempt: async () => ({ error: null }),
  };
}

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

async function notifyActivateProtectionScoped(
  ctx: MerchantAgentAuthContext,
  delivery: PushDelivery,
  customerUserId: string,
  orderId: string,
  orderNumber: string
): Promise<void> {
  const { data: claimedIds, error: claimError } = await ctx.supabase.rpc(
    'merchant_agent_claim_activation_reminder_policies',
    {
      p_merchant_id: ctx.merchantId,
      p_order_id: orderId,
    }
  );
  if (claimError || !Array.isArray(claimedIds) || claimedIds.length === 0) {
    return;
  }

  const releaseClaims = async () => {
    await ctx.supabase.rpc(
      'merchant_agent_release_activation_reminder_policies',
      {
        p_merchant_id: ctx.merchantId,
        p_order_id: orderId,
        p_policy_ids: claimedIds,
      }
    );
  };

  try {
    const message = activateProtectionMessage(orderId, orderNumber);
    const result = await notifyCustomerWithStore(
      delivery,
      customerUserId,
      message.title,
      message.body,
      message.data,
      'orders',
      { merchantId: ctx.merchantId }
    );
    if (result.sent === 0 && result.deliveryOutcome !== 'unknown') {
      await releaseClaims();
    }
  } catch (err) {
    await releaseClaims();
    throw err;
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

    if (!order?.customer_id) {
      return;
    }

    const { data: customer } = await ctx.supabase
      .from('customers')
      .select('user_id')
      .eq('id', order.customer_id)
      .maybeSingle();

    if (!customer?.user_id) {
      return;
    }

    const resolvedOrderNumber = order.order_number ?? orderNumber ?? orderId;
    const delivery = createMerchantAgentOrderPushDelivery(ctx, orderId);

    const deferToGigPickup = await shouldDeferShippedNotificationToGigPickup(
      ctx.supabase,
      orderId,
      newStatus,
      order.shipping_provider === 'GIGL'
    );

    if (!deferToGigPickup) {
      const title =
        STATUS_TITLES[newStatus] || `Order Update: #${resolvedOrderNumber}`;
      const body = getOrderStatusBody(resolvedOrderNumber, newStatus);
      await notifyCustomerWithStore(
        delivery,
        customer.user_id,
        title,
        body,
        {
          type: 'order_update',
          orderId,
          orderNumber: resolvedOrderNumber,
          status: newStatus,
        },
        'orders',
        { merchantId: ctx.merchantId }
      );
    }

    if (newStatus === 'delivered' || newStatus === 'completed') {
      await notifyActivateProtectionScoped(
        ctx,
        delivery,
        customer.user_id,
        orderId,
        resolvedOrderNumber
      );
    }
  });
}
