import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { provisionCreditOrderDva } from '@/app/api/orders/[id]/ship-on-credit/provision-credit-order-dva';
import { logger } from '@/lib/logger';
import { createShippingQuoteRouteProof } from '@/lib/shipping/shipping-quote-route-proof';
import { orderTrackingSchema } from '@/schemas/partner-order-tracking';

export async function preparePartnerInvoicePayment({
  db,
  merchantId,
  connectionId,
  orderId,
  recipient,
  requestId,
}: {
  db: SupabaseClient;
  merchantId: string;
  connectionId: string;
  orderId: string;
  recipient: { name: string; email: string };
  requestId: string;
}) {
  async function readInvoice() {
    const { data, error } = await db.rpc('read_partner_order_tracking', {
      p_merchant_id: merchantId,
      p_order_id: orderId,
      p_connection_id: connectionId,
      p_route_proof: createShippingQuoteRouteProof({
        action: 'read_partner_order_tracking',
        merchantId,
        subjectId: orderId,
        payload: { connection_id: connectionId },
      }),
    });
    if (error) return null;
    const tracking = orderTrackingSchema.safeParse(data);
    return tracking.success && tracking.data.order_id === orderId
      ? tracking.data
      : null;
  }

  try {
    const tracking = await readInvoice();
    if (!tracking) return null;
    const invoice = tracking.invoice_payment;
    if (!invoice || invoice.account || invoice.balance_minor === 0) {
      return invoice;
    }
    if (
      !['unpaid', 'pending', 'partially_paid'].includes(
        tracking.payment_status
      ) ||
      tracking.shipping_status === 'cancelled'
    ) {
      return invoice;
    }
    await provisionCreditOrderDva({
      customerEmail: recipient.email,
      customerName: recipient.name,
      orderId,
      supabase: db,
    });
    return (await readInvoice())?.invoice_payment ?? invoice;
  } catch {
    logger.warn({
      message: 'Partner invoice account preparation unavailable',
      connectionId,
      requestId,
    });
  }
  return undefined;
}
