import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { getStorefrontAccountDocumentData } from '@/lib/storefront-account-document-data';
import { loadStorefrontCustomerPaymentAccounts } from '@/lib/storefront-customer-payment-accounts';
import { loadStorefrontCustomerTaxSubtotals } from '@/lib/storefront-customer-tax-subtotals';
import { loadStorefrontCustomerTransactions } from '@/lib/storefront-customer-transactions';
import { resolveReceiptPolicyLinks } from '@/lib/storefront-trust/receipt-policy-links';
import { createStorefrontDocumentSupabaseMock } from './storefront-account-document-data.test-support';

vi.mock('@/lib/storefront-trust/receipt-policy-links', () => ({
  resolveReceiptPolicyLinks: vi.fn(),
}));

vi.mock('@/lib/storefront-customer-transactions', () => ({
  loadStorefrontCustomerTransactions: vi.fn(),
}));
vi.mock('@/lib/storefront-customer-payment-accounts', () => ({
  loadStorefrontCustomerPaymentAccounts: vi.fn(),
}));
vi.mock('@/lib/storefront-customer-tax-subtotals', () => ({
  loadStorefrontCustomerTaxSubtotals: vi.fn(),
}));

function createSupabaseMock(options?: {
  merchantResult?: {
    data: { id: string; slug: string } | null;
    error: unknown;
  };
  customerResult?: { data: { id: string } | null; error: unknown };
}) {
  const merchantQuery = {
    select: () => merchantQuery,
    eq: () => merchantQuery,
    maybeSingle: async () =>
      options?.merchantResult ?? {
        data: { id: 'merchant-1', slug: 'ogabassey' },
        error: null,
      },
  };
  const customerQuery = {
    select: () => customerQuery,
    eq: () => customerQuery,
    maybeSingle: async () =>
      options?.customerResult ?? {
        data: { id: 'customer-1' },
        error: null,
      },
  };

  return {
    from(table: string) {
      if (table === 'merchants') {
        return merchantQuery;
      }

      if (table === 'customers') {
        return customerQuery;
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  } as unknown as SupabaseClient;
}

describe('storefront account document data fetching', () => {
  it('loads the original invoice snapshot for an amended mobile app order', async () => {
    const documentId = '11111111-1111-4111-8111-111111111111';
    const { supabase, rpc } = createStorefrontDocumentSupabaseMock({
      orderPatch: {
        source: 'mobile_app',
        total: 120_000,
        amount_paid: 120_000,
      },
      amendmentDocument: {
        amendment: {
          state: 'settled',
          holdFulfillment: false,
          balanceDueMinor: 0,
          refundOwedMinor: 0,
          documentId,
          documentNumber: 1,
        },
        documentNumber: null,
        inputs: {
          merchantRecordedPricing: true,
          payments: [
            {
              amount: 100_000,
              created_at: '2026-12-01T12:00:00Z',
              gateway: 'credit_direct',
              status: 'completed',
              transaction_type: 'payment',
            },
          ],
          order: {
            total: 100_000,
            subtotal: 90_000,
            shipping_fee: 8_000,
            gift_wrapping_fee: 2_000,
            tax_basis: 'inclusive',
            tax_amount: 2_000,
            amount_paid: 100_000,
            tax_exclusive_amount: 90_000,
            tax_inclusive_amount: 92_000,
            payment_status: 'paid',
          },
          items: [
            {
              id: 'original',
              name: 'Original phone',
              price: 90_000,
              quantity: 1,
            },
          ],
        },
      },
    });
    vi.mocked(loadStorefrontCustomerTransactions).mockResolvedValue({
      data: [],
      error: null,
    });
    vi.mocked(loadStorefrontCustomerPaymentAccounts).mockResolvedValue({
      data: [],
      error: null,
    });
    vi.mocked(loadStorefrontCustomerTaxSubtotals).mockResolvedValue({
      data: [],
      error: null,
    });
    const data = await getStorefrontAccountDocumentData({
      supabase,
      userId: 'user-1',
      merchantSlug: 'ogabassey',
      orderId: 'order-1',
    });
    expect(rpc).toHaveBeenCalledWith('read_paid_order_amendment_document', {
      p_order_id: 'order-1',
      p_version: 'original',
    });
    expect(data.order.total).toBe(100_000);
    expect(data.invoiceData.merchantRecordedPricing).toBe(true);
    expect(data.invoiceData.tax_exclusive_amount).toBe(98_000);
    expect(data.invoiceData.tax_inclusive_amount).toBe(100_000);
    expect(data.receiptOrder.gift_wrapping_fee).toBe(2_000);
    expect(data.receiptOrder.transactions).toEqual([
      expect.objectContaining({ amount: 100_000 }),
    ]);
    expect(data.receiptOrder.tax_basis).toBe('inclusive');
    expect(data.receiptOrder.items[0]?.product_name).toBe('Original phone');
  });

  it('uses pinned payments for unamended merchant-recorded documents instead of live transactions', async () => {
    const { supabase } = createStorefrontDocumentSupabaseMock({
      orderPatch: {
        source: 'mobile_app',
        payment_status: 'paid',
        total: 120_000,
        amount_paid: 120_000,
      },
      amendmentDocument: {
        amendment: null,
        documentNumber: null,
        inputs: {
          merchantRecordedPricing: true,
          payments: [
            {
              amount: 100_000,
              created_at: '2026-12-01T12:00:00Z',
              gateway: 'credit_direct',
              status: 'completed',
              transaction_type: 'payment',
            },
          ],
          order: {
            total: 100_000,
            subtotal: 100_000,
            shipping_fee: 0,
            tax_amount: 0,
            amount_paid: 100_000,
            tax_exclusive_amount: 100_000,
            tax_inclusive_amount: 100_000,
            payment_status: 'paid',
          },
          items: [
            {
              id: 'original',
              name: 'Original phone',
              price: 100_000,
              quantity: 1,
            },
          ],
          taxSubtotals: [],
        },
      },
    });
    vi.mocked(loadStorefrontCustomerTransactions)
      .mockReset()
      .mockResolvedValue({
        data: [
          {
            id: 'txn-1',
            order_id: 'order-1',
            amount: 100_000,
            created_at: '2026-12-01T12:00:00Z',
            description: 'Original payment',
            metadata: null,
            gateway: 'credit_direct',
            status: 'completed',
            transaction_type: 'payment',
            payment_method: null,
          },
          {
            id: 'txn-2',
            order_id: 'order-1',
            amount: 20_000,
            created_at: '2026-12-05T12:00:00Z',
            description: 'Surcharge recorded concurrently',
            metadata: null,
            gateway: 'manual',
            status: 'completed',
            transaction_type: 'payment',
            payment_method: 'bank_transfer',
          },
        ],
        error: null,
      });
    vi.mocked(loadStorefrontCustomerPaymentAccounts).mockResolvedValue({
      data: [],
      error: null,
    });
    vi.mocked(loadStorefrontCustomerTaxSubtotals).mockResolvedValue({
      data: [],
      error: null,
    });

    const data = await getStorefrontAccountDocumentData({
      supabase,
      userId: 'user-1',
      merchantSlug: 'ogabassey',
      orderId: 'order-1',
    });

    expect(loadStorefrontCustomerTransactions).not.toHaveBeenCalled();
    expect(data.receiptOrder.total).toBe(100_000);
    expect(data.receiptOrder.transactions).toEqual([
      expect.objectContaining({ amount: 100_000 }),
    ]);
  });

  it('throws a store-specific not-found error when the merchant lookup fails', async () => {
    await expect(
      getStorefrontAccountDocumentData({
        supabase: createSupabaseMock({
          merchantResult: {
            data: null,
            error: null,
          },
        }),
        userId: 'user-1',
        merchantSlug: 'ogabassey',
        orderId: 'order-1',
      })
    ).rejects.toMatchObject({
      message: 'Store not found',
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  it.each([
    { amount: -50, receiptEligible: false },
    { amount: 100, receiptEligible: true },
  ])('preserves document eligibility for a settled transaction of $amount even when optional policy links fail', async ({
    amount,
    receiptEligible,
  }) => {
    const order = {
      id: 'order-1',
      order_number: 'ORD-1',
      created_at: '2026-09-01T00:00:00Z',
      updated_at: null,
      tracking_number: null,
      shipping_status: 'pending',
      payment_status: 'paid',
      shipping_provider: null,
      shipping_rate_id: null,
      shipping_rate_name: null,
      shipping_pickup_details: null,
      payment_method: null,
      currency: 'NGN',
      total: 100,
      subtotal: 100,
      shipping_fee: 0,
      tax_amount: 0,
      discount_amount: 0,
      amount_paid: 100,
      customer_name: 'Ada',
      customer_email: 'ada@example.com',
      customer_phone: null,
      recorded_by_user_id: 'staff-1',
      import_job_id: null,
      external_source: null,
      is_credit_order: false,
      invoice_type_code: null,
      invoice_note: null,
      fulfillment_details: null,
    };
    const items = [
      {
        id: 'item-1',
        product_id: 'prod-1',
        variant_id: null,
        condition: null,
        variant_name: null,
        name: 'Device',
        item_description: 'Midnight 128GB',
        quantity: 1,
        price: 100,
      },
    ];
    const queryFor = (data: unknown) => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data, error: null }),
        // biome-ignore lint/suspicious/noThenProperty: Supabase query builders are awaitable.
        then: (resolve: (value: unknown) => unknown) =>
          resolve({ data, error: null }),
      };
      return query;
    };
    const supabase = {
      from: (table: string) => {
        if (table === 'merchants')
          return queryFor({ id: 'merchant-1', slug: 'ogabassey' });
        if (table === 'customers') return queryFor({ id: 'customer-1' });
        if (table === 'orders') return queryFor(order);
        if (table === 'order_items') return queryFor(items);
        throw new Error(`Unexpected table: ${table}`);
      },
      rpc: async (name: string) => ({
        data: name === 'read_paid_order_amendment_document' ? null : false,
        error: null,
      }),
    };
    vi.mocked(loadStorefrontCustomerTransactions).mockResolvedValue({
      data: [
        {
          id: 'txn-1',
          order_id: 'order-1',
          amount,
          created_at: '2026-09-30T09:00:00Z',
          description: null,
          metadata: null,
          gateway: null,
          status: 'completed',
          transaction_type: 'payment',
          payment_method: null,
        },
      ],
      error: null,
    });
    vi.mocked(loadStorefrontCustomerPaymentAccounts).mockResolvedValue({
      data: [],
      error: null,
    });
    vi.mocked(loadStorefrontCustomerTaxSubtotals).mockResolvedValue({
      data: [],
      error: null,
    });

    vi.mocked(resolveReceiptPolicyLinks)
      .mockReset()
      .mockRejectedValue(new Error('Domain lookup unavailable'));
    const data = await getStorefrontAccountDocumentData({
      supabase: supabase as unknown as SupabaseClient,
      userId: 'user-1',
      merchantSlug: 'ogabassey',
      orderId: 'order-1',
      includeReceiptPolicyLinks: true,
    });

    expect(data.order.current_document_kind).toBe(
      receiptEligible ? 'receipt' : 'invoice'
    );
    expect(data.order.receipt_eligible).toBe(receiptEligible);
    expect(data.receiptPolicyLinks).toBeUndefined();
    expect(resolveReceiptPolicyLinks).toHaveBeenCalledTimes(
      receiptEligible ? 1 : 0
    );
    expect(data.receiptOrder.items[0]?.description).toBe('Midnight 128GB');
  });

  it('throws a customer-specific not-found error when the customer lookup fails', async () => {
    await expect(
      getStorefrontAccountDocumentData({
        supabase: createSupabaseMock({
          customerResult: {
            data: null,
            error: null,
          },
        }),
        userId: 'user-1',
        merchantSlug: 'ogabassey',
        orderId: 'order-1',
      })
    ).rejects.toMatchObject({
      message: 'Customer not found',
      status: 404,
      code: 'NOT_FOUND',
    });
  });
});
