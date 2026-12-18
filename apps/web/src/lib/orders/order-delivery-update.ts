import type { SupabaseClient } from '@supabase/supabase-js';
import type { NormalizedShipmentStatus } from '@/lib/shipping/types';

export const WEBHOOK_ORDER_STATUS_MAP: Record<
  NormalizedShipmentStatus,
  string
> = {
  pending: 'pending',
  booked: 'shipped',
  pickup_scheduled: 'shipped',
  picked_up: 'shipped',
  in_transit: 'shipped',
  out_for_delivery: 'shipped',
  delivered: 'delivered',
  cancelled: 'cancelled',
  failed: 'failed',
  returned: 'returned',
};

export function buildOrderStatusUpdates({
  payment_status,
  shipping_status,
  notes,
  existingDeliveredAt,
  now = new Date(),
}: {
  payment_status?: string;
  shipping_status?: string;
  notes?: string | null;
  existingDeliveredAt?: string | null;
  now?: Date;
}): Record<string, unknown> {
  const updates: Record<string, unknown> = {};

  if (payment_status !== undefined) {
    updates.payment_status = payment_status;
  }
  if (shipping_status !== undefined) {
    updates.shipping_status = shipping_status;
    if (
      (shipping_status === 'delivered' || shipping_status === 'completed') &&
      !existingDeliveredAt
    ) {
      updates.delivered_at = now.toISOString();
    }
  }
  if (notes !== undefined) {
    updates.notes = notes;
  }

  return updates;
}

export async function syncOrderShippingDeliveryFromWebhook(
  supabase: Pick<SupabaseClient, 'from'>,
  orderId: string,
  normalizedStatus: NormalizedShipmentStatus,
  eventTimestamp: Date
): Promise<string> {
  const nextOrderShippingStatus =
    WEBHOOK_ORDER_STATUS_MAP[normalizedStatus] || 'processing';
  const orderUpdate: { shipping_status: string; delivered_at?: string } = {
    shipping_status: nextOrderShippingStatus,
  };
  if (normalizedStatus === 'delivered') {
    orderUpdate.delivered_at = eventTimestamp.toISOString();
  }

  const orderUpdateResult = await supabase
    .from('orders')
    .update(orderUpdate)
    .eq('id', orderId);
  if (orderUpdateResult?.error) {
    console.error(
      'Failed to update order shipping status from webhook:',
      orderUpdateResult.error
    );
  }

  return WEBHOOK_ORDER_STATUS_MAP[normalizedStatus] || normalizedStatus;
}

export async function syncOrderShippingDeliveryFromTracking(
  supabase: Pick<SupabaseClient, 'from'>,
  {
    orderId,
    shippingStatus,
    carrierDeliveredAt,
    now = new Date(),
  }: {
    orderId: string;
    shippingStatus: string;
    carrierDeliveredAt?: string | null;
    now?: Date;
  }
): Promise<{ error: unknown }> {
  const orderUpdate: { shipping_status: string; delivered_at?: string } = {
    shipping_status: shippingStatus,
  };
  if (shippingStatus === 'delivered' && carrierDeliveredAt) {
    orderUpdate.delivered_at = carrierDeliveredAt;
  }

  const { error: orderUpdateError } = await supabase
    .from('orders')
    .update(orderUpdate)
    .eq('id', orderId);
  if (orderUpdateError) {
    return { error: orderUpdateError };
  }

  if (shippingStatus === 'delivered' && !carrierDeliveredAt) {
    // Carrier tracking omitted `actualDelivery`; only backfill `delivered_at`
    // when null so previously stored delivery timestamps stay intact.
    const { error: backfillError } = await supabase
      .from('orders')
      .update({ delivered_at: now.toISOString() })
      .eq('id', orderId)
      .is('delivered_at', null);
    if (backfillError) {
      console.error(
        'Error backfilling order delivery timestamp from tracking:',
        {
          error: backfillError,
          orderId,
        }
      );
    }
  }

  return { error: null };
}
