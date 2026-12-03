import { expect, it } from 'vitest';
import { getOrderAmendmentTransactions } from './getOrderAmendmentTransactions';

it('publishes only settled item-change transactions', () => {
  const transaction = {
    amount: 5000,
    created_at: '2026-12-03T12:04:00Z',
    gateway_reference: 'test-reference',
  };
  const cash = {
    ...transaction,
    gateway: 'manual',
    metadata: { paid_order_amendment_id: 'change-1', payment_method: 'cash' },
    transaction_type: 'payment',
  };
  const refund = {
    ...transaction,
    gateway: 'paystack',
    metadata: { paid_order_amendment_refund_id: 'refund-1' },
    transaction_type: 'refund',
  };

  const result = getOrderAmendmentTransactions([
    { ...cash, id: 'pending-cash', status: 'pending' },
    { ...cash, id: 'paid-cash', status: 'completed' },
    { ...refund, id: 'failed-refund', status: 'failed' },
    { ...refund, id: 'settled-refund', status: 'completed' },
  ]);

  expect(result.amendment_payments.map((row) => row.id)).toEqual(['paid-cash']);
  expect(result.amendment_refunds.map((row) => row.id)).toEqual([
    'settled-refund',
  ]);
});

it('ignores untagged initial payments and malformed amounts or metadata', () => {
  const payment = {
    id: 'capture',
    gateway: 'manual',
    gateway_reference: null,
    created_at: '2026-12-03T12:04:00Z',
    status: 'completed',
    transaction_type: 'payment',
  };
  expect(
    getOrderAmendmentTransactions([
      { ...payment, amount: 100, metadata: { payment_method: 'cash' } },
      { ...payment, amount: 100, metadata: ['cash'] },
      {
        ...payment,
        amount: 'invalid',
        metadata: {
          paid_order_amendment_id: 'change-1',
          payment_method: 'cash',
        },
      },
    ])
  ).toEqual({
    amount_refunded: 0,
    amendment_payments: [],
    amendment_refunds: [],
  });
});

it('labels verified refunds by their actual recorded method', () => {
  const refund = {
    amount: 5000,
    created_at: '2026-12-03T12:04:00Z',
    gateway: 'credit_direct',
    gateway_reference: 'verified-refund:internal-evidence-id',
    transaction_type: 'refund',
    metadata: { verified_refund_evidence_id: 'evidence-id', method: 'pos' },
  };
  expect(
    getOrderAmendmentTransactions([
      { ...refund, id: 'completed-refund', status: 'completed' },
      { ...refund, id: 'pending-refund', status: 'pending' },
    ]).amendment_refunds
  ).toEqual([
    {
      id: 'completed-refund',
      amount: 5000,
      method: 'POS',
      recordedAt: '2026-12-03T12:04:00Z',
    },
  ]);
});
