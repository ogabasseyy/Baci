import { beforeEach, describe, expect, it } from 'vitest';
import {
  fetchOrderByIdForTest as fetchOrderById,
  orderDetailsTestMocks,
  resetOrderDetailsMocks,
} from './useOrderDetails.test-support';

const { supabaseMock } = orderDetailsTestMocks;

describe('fetchOrderById core details', () => {
  beforeEach(resetOrderDetailsMocks);

  it('applies branch scope when fetching a single order by id', async () => {
    await fetchOrderById('order-1', 'merchant-1', {
      type: 'branch',
      branchId: 'branch-1',
    });

    const orderQuery = supabaseMock.chains.find(
      (chain) => chain.table === 'orders'
    );

    expect(orderQuery?.calls).toEqual(
      expect.arrayContaining([
        { method: 'eq', args: ['id', 'order-1'] },
        { method: 'eq', args: ['merchant_id', 'merchant-1'] },
        { method: 'eq', args: ['branch_id', 'branch-1'] },
      ])
    );
  });

  it('returns calculated payment metadata and mapped order items', async () => {
    supabaseMock.setOrderDetailResult({
      data: {
        id: 'order-1',
        recorded_by_user_id: null,
        total: 100,
        wallet_amount_used: 20,
      },
      error: null,
    });
    supabaseMock.setTableResult('order_items', {
      data: [
        {
          id: 'item-1',
          condition: 'open_box',
          has_assurance: true,
          image_url: 'https://example.test/order-snapshot.jpg',
          item_description: 'Battery health 89%',
          product_id: 'product-1',
          product_match_status: 'linked',
          variant_attributes: { color: 'Blue', storage: '512GB' },
          variant_id: 'variant-1',
          variant_name: 'Blue',
          name: null,
          quantity: 2,
          price: 25,
          products: {
            categories: {
              name: 'Smartphones',
              slug: 'smartphones',
            },
            category: 'Smartphones',
            category_id: 'category-1',
            condition: 'new',
            images: ['https://example.test/image.jpg'],
            name: 'Phone',
          },
        },
      ],
      error: null,
    });
    supabaseMock.setTableResult('transactions', {
      data: [
        {
          id: 'original-payment',
          amount: 15,
          transaction_type: 'payment',
          created_at: '2026-12-03T12:00:00Z',
          metadata: { payment_method: 'cash' },
        },
        {
          id: 'item-refund',
          gateway: 'paystack',
          gateway_reference: '19275788',
          amount: 5,
          transaction_type: 'refund',
          status: 'completed',
          created_at: '2026-12-03T12:05:00Z',
          metadata: { paid_order_amendment_refund_id: 'refund-1' },
        },
        {
          id: 'verified-refund',
          gateway: 'credit_direct',
          gateway_reference: 'verified-refund:merchant-evidence',
          amount: 3,
          transaction_type: 'refund',
          status: 'completed',
          created_at: '2026-12-03T12:10:00Z',
          metadata: {
            method: 'bank_transfer',
            verified_refund_evidence_id: 'merchant-evidence',
          },
        },
        {
          id: 'cancellation-refund',
          amount: 5,
          transaction_type: 'refund',
          status: 'completed',
          created_at: '2026-12-03T12:15:00Z',
          metadata: { payment_transaction_id: 'original-payment' },
        },
        {
          id: 'pending-cancellation',
          amount: 7,
          transaction_type: 'refund',
          status: 'refund_pending',
          created_at: '2026-12-03T12:15:00Z',
          metadata: null,
        },
      ],
      error: null,
    });
    supabaseMock.setTableResult('order_payment_accounts', {
      data: [
        {
          account_name: 'Legacy Store',
          account_number: '0987654321',
          bank_name: 'Kora Bank',
          provider: 'korapay',
          created_at: '2026-08-24T12:00:00.000Z',
        },
        {
          account_name: 'Baci Store',
          account_number: '1234567890',
          bank_name: 'Paystack-Titan',
          provider: 'paystack',
          created_at: new Date().toISOString(),
        },
      ],
      error: null,
    });

    await expect(fetchOrderById('order-1', 'merchant-1')).resolves.toEqual(
      expect.objectContaining({
        amount_paid: 35,
        amount_refunded: 13,
        balance: 65,
        amendment_payments: [],
        amendment_refunds: [
          {
            id: 'item-refund',
            amount: 5,
            recordedAt: '2026-12-03T12:05:00Z',
            provider: 'Paystack',
            reference: '19275788',
          },
          {
            id: 'verified-refund',
            amount: 3,
            recordedAt: '2026-12-03T12:10:00Z',
            method: 'Bank transfer',
          },
        ],
        virtual_account: expect.objectContaining({
          account_name: 'Baci Store',
          account_number: '1234567890',
          bank_name: 'Paystack-Titan',
        }),
        items: [
          expect.objectContaining({
            id: 'item-1',
            category: 'Smartphones',
            category_slug: 'smartphones',
            condition: 'open_box',
            details: 'Battery health 89%',
            image_url: 'https://example.test/order-snapshot.jpg',
            name: 'Phone',
            product_name: 'Phone',
            product_match_status: 'linked',
            quantity: 2,
            variant_attributes: { color: 'Blue', storage: '512GB' },
            variant_id: 'variant-1',
            variant_name: 'Blue',
          }),
        ],
      })
    );

    const transactionQuery = supabaseMock.chains.find(
      (chain) => chain.table === 'transactions'
    );
    expect(transactionQuery?.calls).toEqual(
      expect.arrayContaining([
        { method: 'eq', args: ['order_id', 'order-1'] },
        { method: 'eq', args: ['merchant_id', 'merchant-1'] },
        {
          method: 'or',
          args: [
            'and(transaction_type.eq.payment,status.in.(success,completed)),and(transaction_type.eq.refund,status.in.(completed,refunded))',
          ],
        },
      ])
    );
  });

  it('includes the cash top-up once in gross paid alongside a verified refund', async () => {
    supabaseMock.setOrderDetailResult({
      data: {
        id: 'order-1',
        recorded_by_user_id: null,
        total: 149867.5,
        amount_paid: 149867.5,
        payment_status: 'refunded',
      },
      error: null,
    });
    const recordedAt = '2026-12-03T12:04:00Z';
    supabaseMock.setTableResult('transactions', {
      data: [
        {
          id: 'credit-direct-payment',
          amount: 129867.5,
          transaction_type: 'payment',
          status: 'completed',
          created_at: recordedAt,
          metadata: { payment_method: 'credit_direct' },
        },
        {
          id: 'cash-top-up',
          amount: 20000,
          transaction_type: 'payment',
          status: 'completed',
          gateway: 'manual',
          gateway_reference: 'f7f659bc-6710-468f-9a3a-93034b3f2797',
          created_at: recordedAt,
          metadata: {
            paid_order_amendment_id: 'change-1',
            payment_method: 'cash',
          },
        },
        {
          id: 'verified-funding-refund',
          amount: 129867.5,
          transaction_type: 'refund',
          status: 'completed',
          created_at: recordedAt,
          metadata: {
            verified_refund_evidence_id: 'verified-credit-return',
            method: 'credit_direct',
          },
        },
        {
          id: 'verified-cash-refund',
          amount: 20000,
          transaction_type: 'refund',
          status: 'completed',
          created_at: recordedAt,
          metadata: {
            verified_refund_evidence_id: 'verified-cash-return',
            method: 'cash',
          },
        },
      ],
      error: null,
    });

    const result = await fetchOrderById('order-1', 'merchant-1');

    expect(result.amount_paid).toBe(129867.5 + 20000);
    expect(result.amendment_payments).toEqual([
      { id: 'cash-top-up', amount: 20000, recordedAt, method: 'Cash' },
    ]);
    expect(result.amendment_refunds).toHaveLength(2);
    expect(result.amount_refunded).toBe(result.amount_paid);
    expect(
      result.amendment_refunds.reduce((sum, refund) => sum + refund.amount, 0)
    ).toBe(result.amount_paid);
  });
});
