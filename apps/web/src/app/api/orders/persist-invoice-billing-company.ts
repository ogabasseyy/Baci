import { logger } from '@/lib/logger';

interface BillingCompanyRpcClient {
  rpc: (
    fn: string,
    args: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: unknown }>;
}

export interface PersistInvoiceBillingCompanyInput {
  supabase: BillingCompanyRpcClient;
  order: Record<string, unknown> & {
    id: string;
    tracking_token?: string | null;
  };
  merchantId: string;
  effectivePaymentMethod: string;
  billingCompanyName: string | null | undefined;
}

/**
 * Persists `billing_company_name` on freshly created storefront invoice orders
 * and restores any already-persisted company name on idempotent replays.
 * Only mutates the in-memory `order` when the RPC confirms a persisted value.
 */
export async function persistInvoiceBillingCompany({
  supabase,
  order,
  merchantId,
  effectivePaymentMethod,
  billingCompanyName,
}: PersistInvoiceBillingCompanyInput): Promise<string | null> {
  if (effectivePaymentMethod !== 'invoice' || !order.tracking_token) {
    return null;
  }

  const trimmedCompany = billingCompanyName?.trim() || null;

  const { data, error } = await supabase.rpc(
    'set_storefront_order_billing_company',
    {
      p_order_id: order.id,
      p_merchant_id: merchantId,
      p_tracking_token: order.tracking_token,
      p_billing_company_name: trimmedCompany,
    }
  );

  if (error) {
    logger.warn({
      message: 'Failed to persist billing_company_name on invoice order',
      error,
      orderId: order.id,
      merchantId,
    });
    return null;
  }

  const persisted =
    typeof data === 'string' && data.trim().length > 0 ? data.trim() : null;
  if (persisted) {
    order.billing_company_name = persisted;
  }
  return persisted;
}
