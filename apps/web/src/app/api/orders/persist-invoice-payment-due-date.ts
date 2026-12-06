import {
  isProformaInvoiceDueDays,
  type ProformaInvoiceDueDays,
  parseCalendarDateString,
} from '@baci/shared';
import { logger } from '@/lib/logger';

interface PaymentDueDateRpcClient {
  rpc: (
    fn: string,
    args: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: unknown }>;
}

export interface PersistInvoicePaymentDueDateInput {
  supabase: PaymentDueDateRpcClient;
  order: Record<string, unknown> & {
    id: string;
    tracking_token?: string | null;
  };
  merchantId: string;
  effectivePaymentMethod: string;
  invoiceDueDays: ProformaInvoiceDueDays | null | undefined;
}

/**
 * Persists `payment_due_date` on freshly created storefront proforma invoice
 * orders via the proof-bound RPC (no service_role) and restores any already-
 * persisted due date on idempotent replays.
 */
export async function persistInvoicePaymentDueDate({
  supabase,
  order,
  merchantId,
  effectivePaymentMethod,
  invoiceDueDays,
}: PersistInvoicePaymentDueDateInput): Promise<string | null> {
  if (
    effectivePaymentMethod !== 'invoice' ||
    !order.tracking_token ||
    invoiceDueDays === undefined ||
    invoiceDueDays === null
  ) {
    return null;
  }

  if (!isProformaInvoiceDueDays(invoiceDueDays)) {
    return null;
  }

  const { data, error } = await supabase.rpc(
    'set_storefront_order_payment_due_date',
    {
      p_order_id: order.id,
      p_merchant_id: merchantId,
      p_tracking_token: order.tracking_token,
      p_due_days: invoiceDueDays,
    }
  );

  if (error) {
    logger.warn({
      message: 'Failed to persist payment_due_date on invoice order',
      error,
      orderId: order.id,
      merchantId,
    });
    return null;
  }

  const persisted =
    typeof data === 'string' && parseCalendarDateString(data)
      ? data.trim()
      : null;
  if (persisted) {
    order.payment_due_date = persisted;
  }
  return persisted;
}
