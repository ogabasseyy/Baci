import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@/types/supabase';
import { persistInvoiceBillingCompany } from './persist-invoice-billing-company';

function makeSupabase(rpcResult: { data: unknown; error: unknown }) {
  const rpc = vi.fn().mockResolvedValue(rpcResult);
  return {
    rpc,
    client: { rpc } as unknown as SupabaseClient<Database>,
  };
}

describe('persistInvoiceBillingCompany', () => {
  it('skips non-invoice orders or orders without a tracking token', async () => {
    const { rpc, client } = makeSupabase({ data: 'Acme Ltd', error: null });
    const order = { id: 'order-1', tracking_token: 'tok-1' };

    expect(
      await persistInvoiceBillingCompany({
        supabase: client,
        order,
        merchantId: 'merchant-1',
        effectivePaymentMethod: 'paystack',
        billingCompanyName: 'Acme Ltd',
      })
    ).toBeNull();
    expect(rpc).not.toHaveBeenCalled();

    expect(
      await persistInvoiceBillingCompany({
        supabase: client,
        order: { id: 'order-1', tracking_token: null },
        merchantId: 'merchant-1',
        effectivePaymentMethod: 'invoice',
        billingCompanyName: 'Acme Ltd',
      })
    ).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('sets order.billing_company_name only when the RPC confirms a persisted string', async () => {
    const { rpc, client } = makeSupabase({
      data: 'Access Bank Plc',
      error: null,
    });
    const order: Record<string, unknown> & {
      id: string;
      tracking_token: string;
    } = { id: 'order-1', tracking_token: 'tok-1' };

    const result = await persistInvoiceBillingCompany({
      supabase: client,
      order,
      merchantId: 'merchant-1',
      effectivePaymentMethod: 'invoice',
      billingCompanyName: '  Access Bank Plc  ',
    });

    expect(result).toBe('Access Bank Plc');
    expect(order.billing_company_name).toBe('Access Bank Plc');
    expect(rpc).toHaveBeenCalledWith('set_storefront_order_billing_company', {
      p_order_id: 'order-1',
      p_merchant_id: 'merchant-1',
      p_tracking_token: 'tok-1',
      p_billing_company_name: 'Access Bank Plc',
    });
  });

  it('restores the persisted company name on idempotent replays even when input is omitted', async () => {
    const { rpc, client } = makeSupabase({
      data: 'Access Bank Plc',
      error: null,
    });
    const order: Record<string, unknown> & {
      id: string;
      tracking_token: string;
    } = { id: 'order-1', tracking_token: 'tok-1' };

    const result = await persistInvoiceBillingCompany({
      supabase: client,
      order,
      merchantId: 'merchant-1',
      effectivePaymentMethod: 'invoice',
      billingCompanyName: null,
    });

    expect(result).toBe('Access Bank Plc');
    expect(order.billing_company_name).toBe('Access Bank Plc');
    expect(rpc).toHaveBeenCalledWith('set_storefront_order_billing_company', {
      p_order_id: 'order-1',
      p_merchant_id: 'merchant-1',
      p_tracking_token: 'tok-1',
      p_billing_company_name: null,
    });
  });

  it('does not mutate order when the RPC returns null or an error', async () => {
    const nullCase = makeSupabase({ data: null, error: null });
    const order1: Record<string, unknown> & {
      id: string;
      tracking_token: string;
    } = { id: 'order-1', tracking_token: 'tok-1' };

    expect(
      await persistInvoiceBillingCompany({
        supabase: nullCase.client,
        order: order1,
        merchantId: 'merchant-1',
        effectivePaymentMethod: 'invoice',
        billingCompanyName: 'Access Bank Plc',
      })
    ).toBeNull();
    expect(order1.billing_company_name).toBeUndefined();

    const errorCase = makeSupabase({
      data: null,
      error: { message: 'rpc failed' },
    });
    const order2: Record<string, unknown> & {
      id: string;
      tracking_token: string;
    } = { id: 'order-2', tracking_token: 'tok-2' };

    expect(
      await persistInvoiceBillingCompany({
        supabase: errorCase.client,
        order: order2,
        merchantId: 'merchant-1',
        effectivePaymentMethod: 'invoice',
        billingCompanyName: 'Access Bank Plc',
      })
    ).toBeNull();
    expect(order2.billing_company_name).toBeUndefined();
  });
});
