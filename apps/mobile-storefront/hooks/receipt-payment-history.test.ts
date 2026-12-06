import { describe, expect, it } from '@jest/globals';
import { mapReceiptPaymentHistory } from './receipt-payment-history';

describe('mapReceiptPaymentHistory', () => {
  it.each([
    'payment',
    'refund',
    'legacy',
    null,
    undefined,
  ])('projects receipt fields for a %s transaction kind', (kind) => {
    const receiptFields = {
      amount: 1200,
      created_at: null,
      description: 'Device adjustment',
      metadata: { payment_method: 'bank_transfer' },
    };

    expect(
      mapReceiptPaymentHistory([
        {
          ...receiptFields,
          status: 'completed',
          gateway: 'paystack',
          transaction_type: kind,
        },
      ])
    ).toStrictEqual([
      kind === 'payment' || kind === 'refund'
        ? { ...receiptFields, transaction_type: kind }
        : receiptFields,
    ]);
  });

  it('returns no entries for empty payment history', () => {
    expect(mapReceiptPaymentHistory([])).toEqual([]);
  });
});
