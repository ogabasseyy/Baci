import { describe, expect, it } from '@jest/globals';
import {
  mapCustomerTransactionRpcRows,
  normalizeReceiptTransactions,
} from './receipt-transaction-mappers';

describe('mapCustomerTransactionRpcRows', () => {
  it('maps the customer-safe DVA projection into receipt transaction metadata', () => {
    expect(
      mapCustomerTransactionRpcRows([
        {
          amount: 1000,
          created_at: '2026-08-27T12:00:00.000Z',
          description: 'Paystack transfer',
          dva_account_number: '1234567890',
          gateway: 'paystack',
          order_id: 'order-1',
          status: 'completed',
          transaction_type: 'payment',
        },
      ])
    ).toEqual([
      {
        amount: 1000,
        created_at: '2026-08-27T12:00:00.000Z',
        description: 'Paystack transfer',
        gateway: 'paystack',
        metadata: { dva_account_number: '1234567890' },
        order_id: 'order-1',
        status: 'completed',
        transaction_type: 'payment',
      },
    ]);
  });

  it('returns no transactions for a null RPC result', () => {
    expect(mapCustomerTransactionRpcRows(null)).toEqual([]);
  });

  it('coerces PostgREST decimal amounts strictly for the detail gate', () => {
    const mapped = mapCustomerTransactionRpcRows([
      {
        amount: '1000.50',
        created_at: '2026-08-27T12:00:00.000Z',
        order_id: 'order-1',
      },
      {
        amount: '',
        created_at: '2026-08-27T12:00:00.000Z',
        order_id: 'order-1',
      },
      {
        amount: true,
        created_at: '2026-08-27T12:00:00.000Z',
        order_id: 'order-1',
      },
    ]);

    expect(mapped[0]?.amount).toBe(1000.5);
    // Blank/bool must fail the detail closed, never mask to 0/1.
    expect(mapped[1]?.amount).toBeNaN();
    expect(mapped[2]?.amount).toBeNaN();
  });

  it('carries the recorded payment method into metadata like the email', () => {
    expect(
      mapCustomerTransactionRpcRows([
        {
          amount: 1000,
          created_at: '2026-08-27T12:00:00.000Z',
          description: 'Manual payment note',
          dva_account_number: null,
          gateway: null,
          order_id: 'order-1',
          payment_method: 'bank_transfer',
          status: 'completed',
          transaction_type: 'payment',
        },
      ])
    ).toEqual([
      expect.objectContaining({
        metadata: { payment_method: 'bank_transfer' },
      }),
    ]);
  });

  it('preserves null timestamps for the detail date fallback', () => {
    // transactions.created_at is nullable: the mapper keeps the null and
    // dating skips it like the emailed renderer, instead of dropping the row.
    const mapped = mapCustomerTransactionRpcRows([
      { amount: 100, created_at: null, order_id: 'order-1' },
    ]);

    expect(mapped).toHaveLength(1);
    expect(mapped[0]?.created_at).toBeNull();
  });

  it('keeps DVA metadata alongside the recorded method', () => {
    expect(
      mapCustomerTransactionRpcRows([
        {
          amount: 1000,
          created_at: '2026-08-27T12:00:00.000Z',
          description: 'Paystack transfer',
          dva_account_number: '1234567890',
          gateway: 'paystack',
          order_id: 'order-1',
          payment_method: 'bank_transfer',
          status: 'completed',
          transaction_type: 'payment',
        },
      ])
    ).toEqual([
      expect.objectContaining({
        metadata: {
          dva_account_number: '1234567890',
          payment_method: 'bank_transfer',
        },
      }),
    ]);
  });

  it('maps corrupt payloads and rows to nothing instead of throwing', () => {
    expect(mapCustomerTransactionRpcRows(null)).toEqual([]);
    expect(mapCustomerTransactionRpcRows({})).toEqual([]);
    expect(mapCustomerTransactionRpcRows([null, 7, []])).toEqual([]);
  });

  it('drops rows without a usable order_id instead of grouping undefined', () => {
    expect(
      mapCustomerTransactionRpcRows([
        { amount: 100, created_at: null },
        { amount: 100, created_at: null, order_id: '' },
        { amount: 100, created_at: null, order_id: 7 },
      ])
    ).toEqual([]);
  });
});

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

  it('returns undefined when transactions are absent', () => {
    expect(normalizeReceiptTransactions(undefined)).toBeUndefined();
    expect(normalizeReceiptTransactions(null)).toBeUndefined();
  });
});
