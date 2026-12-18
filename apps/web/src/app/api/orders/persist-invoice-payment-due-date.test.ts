import { describe, expect, it, vi } from 'vitest';
import { persistInvoicePaymentDueDate } from './persist-invoice-payment-due-date';

describe('persistInvoicePaymentDueDate', () => {
  it('skips non-invoice orders, missing tracking tokens, and omitted due days', async () => {
    const rpc = vi.fn();

    await expect(
      persistInvoicePaymentDueDate({
        supabase: { rpc },
        order: { id: 'order-1', tracking_token: 'track-1' },
        merchantId: 'merchant-1',
        effectivePaymentMethod: 'paystack',
        invoiceDueDays: 3,
      })
    ).resolves.toBeNull();

    await expect(
      persistInvoicePaymentDueDate({
        supabase: { rpc },
        order: { id: 'order-1', tracking_token: null },
        merchantId: 'merchant-1',
        effectivePaymentMethod: 'invoice',
        invoiceDueDays: 3,
      })
    ).resolves.toBeNull();

    await expect(
      persistInvoicePaymentDueDate({
        supabase: { rpc },
        order: { id: 'order-1', tracking_token: 'track-1' },
        merchantId: 'merchant-1',
        effectivePaymentMethod: 'invoice',
        invoiceDueDays: undefined,
      })
    ).resolves.toBeNull();

    expect(rpc).not.toHaveBeenCalled();
  });

  it('persists payment_due_date when the proof-bound RPC returns a valid YYYY-MM-DD date', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: '2026-12-09',
      error: null,
    });
    const order: Record<string, unknown> & {
      id: string;
      tracking_token: string;
    } = {
      id: 'order-1',
      tracking_token: 'track-1',
    };

    const result = await persistInvoicePaymentDueDate({
      supabase: { rpc },
      order,
      merchantId: 'merchant-1',
      effectivePaymentMethod: 'invoice',
      invoiceDueDays: 3,
    });

    expect(result).toBe('2026-12-09');
    expect(order.payment_due_date).toBe('2026-12-09');
    expect(rpc).toHaveBeenCalledWith('set_storefront_order_payment_due_date', {
      p_order_id: 'order-1',
      p_merchant_id: 'merchant-1',
      p_tracking_token: 'track-1',
      p_due_days: 3,
    });
  });

  it('normalizes Date objects and ISO timestamp strings returned by SQL drivers for DATE columns', async () => {
    const dateOrder: Record<string, unknown> & {
      id: string;
      tracking_token: string;
    } = {
      id: 'order-date',
      tracking_token: 'track-date',
    };
    const dateRpc = vi.fn().mockResolvedValue({
      data: new Date('2026-12-09T00:00:00.000Z'),
      error: null,
    });

    await expect(
      persistInvoicePaymentDueDate({
        supabase: { rpc: dateRpc },
        order: dateOrder,
        merchantId: 'merchant-1',
        effectivePaymentMethod: 'invoice',
        invoiceDueDays: 3,
      })
    ).resolves.toBe('2026-12-09');
    expect(dateOrder.payment_due_date).toBe('2026-12-09');

    const timestampOrder: Record<string, unknown> & {
      id: string;
      tracking_token: string;
    } = {
      id: 'order-ts',
      tracking_token: 'track-ts',
    };
    const timestampRpc = vi.fn().mockResolvedValue({
      data: '2026-12-13T00:00:00.000Z',
      error: null,
    });

    await expect(
      persistInvoicePaymentDueDate({
        supabase: { rpc: timestampRpc },
        order: timestampOrder,
        merchantId: 'merchant-1',
        effectivePaymentMethod: 'invoice',
        invoiceDueDays: 7,
      })
    ).resolves.toBe('2026-12-13');
    expect(timestampOrder.payment_due_date).toBe('2026-12-13');

    const invalidDateOrder: Record<string, unknown> & {
      id: string;
      tracking_token: string;
    } = {
      id: 'order-bad-date',
      tracking_token: 'track-bad-date',
    };
    const invalidDateRpc = vi.fn().mockResolvedValue({
      data: new Date('invalid'),
      error: null,
    });

    await expect(
      persistInvoicePaymentDueDate({
        supabase: { rpc: invalidDateRpc },
        order: invalidDateOrder,
        merchantId: 'merchant-1',
        effectivePaymentMethod: 'invoice',
        invoiceDueDays: 7,
      })
    ).resolves.toBeNull();
    expect(invalidDateOrder.payment_due_date).toBeUndefined();
  });

  it('does not mutate the order when the RPC errors or returns an invalid date', async () => {
    const errorOrder: Record<string, unknown> & {
      id: string;
      tracking_token: string;
    } = {
      id: 'order-1',
      tracking_token: 'track-1',
    };
    const errorRpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'rpc failed' },
    });

    await expect(
      persistInvoicePaymentDueDate({
        supabase: { rpc: errorRpc },
        order: errorOrder,
        merchantId: 'merchant-1',
        effectivePaymentMethod: 'invoice',
        invoiceDueDays: 7,
      })
    ).resolves.toBeNull();
    expect(errorOrder.payment_due_date).toBeUndefined();

    const invalidOrder: Record<string, unknown> & {
      id: string;
      tracking_token: string;
    } = {
      id: 'order-2',
      tracking_token: 'track-2',
    };
    const invalidRpc = vi.fn().mockResolvedValue({
      data: 'not-a-date',
      error: null,
    });

    await expect(
      persistInvoicePaymentDueDate({
        supabase: { rpc: invalidRpc },
        order: invalidOrder,
        merchantId: 'merchant-1',
        effectivePaymentMethod: 'invoice',
        invoiceDueDays: 7,
      })
    ).resolves.toBeNull();
    expect(invalidOrder.payment_due_date).toBeUndefined();
  });
});
