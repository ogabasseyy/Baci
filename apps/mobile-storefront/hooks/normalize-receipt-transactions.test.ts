import { describe, expect, it } from '@jest/globals';
import { normalizeReceiptTransactions } from './normalize-receipt-transactions';

describe('normalizeReceiptTransactions', () => {
  it('preserves payment and refund types and narrows null or unknown values to undefined', () => {
    const normalized = normalizeReceiptTransactions([
      {
        amount: 1000,
        created_at: '2026-08-27T12:00:00.000Z',
        description: 'Card payment',
        metadata: null,
        transaction_type: 'payment',
      },
      {
        amount: 250,
        created_at: '2026-08-28T12:00:00.000Z',
        description: 'Partial refund',
        metadata: null,
        transaction_type: 'refund',
        status: 'completed',
      },
      {
        amount: 500,
        created_at: null,
        description: 'Legacy row',
        metadata: null,
        transaction_type: null,
      },
      {
        amount: 100,
        created_at: null,
        description: 'Unrecognized type',
        metadata: null,
        transaction_type: 'chargeback',
      },
    ]);

    expect(normalized?.map((row) => row.transaction_type)).toEqual([
      'payment',
      'refund',
      undefined,
      undefined,
    ]);
  });

  it.each([
    'pending',
    'refund_pending',
    'processing',
    'failed',
    'success',
    null,
    undefined,
  ])('omits refunds with status %s', (status) => {
    expect(
      normalizeReceiptTransactions([
        {
          amount: 250,
          created_at: null,
          description: 'Partial refund',
          metadata: null,
          transaction_type: 'refund',
          status,
        },
      ])
    ).toEqual([]);
  });

  it('returns undefined when transactions are absent', () => {
    expect(normalizeReceiptTransactions(undefined)).toBeUndefined();
    expect(normalizeReceiptTransactions(null)).toBeUndefined();
  });
});
