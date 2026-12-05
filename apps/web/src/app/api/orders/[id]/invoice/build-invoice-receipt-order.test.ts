import { describe, expect, it } from 'vitest';
import {
  type BuildInvoiceReceiptOrderInput,
  buildInvoiceReceiptOrder,
} from './build-invoice-receipt-order';

function createBaseInput(
  overrides: Partial<BuildInvoiceReceiptOrderInput> = {}
): BuildInvoiceReceiptOrderInput {
  return {
    order: {
      invoice_issue_date: '2026-12-01',
      created_at: '2026-12-01T10:00:00.000Z',
      payment_status: 'unpaid',
      payment_method: 'bank_transfer',
      is_credit_order: false,
      billing_company_name: 'Access Bank Limited',
    },
    invoiceData: {
      invoice_number: 'INV-2026-001',
      currency: 'NGN',
      total: 150000,
      subtotal: 150000,
      shipping_fee: 0,
      tax_amount: 0,
      discount_amount: 0,
      customer: {
        name: 'Ada Okafor',
        email: 'ada@example.com',
        phone: '+2348012345678',
      },
    },
    amountPaid: 50000,
    shippingAddress: {
      street: '14 Allen Avenue',
      city: 'Ikeja',
      state: 'Lagos',
    },
    paymentAccount: {
      account_number: '0123456789',
      bank_name: 'Wema Bank',
      account_name: 'Ogabassey Checkout',
    },
    fulfillmentDetails: null,
    items: [
      {
        name: 'iPhone 16 Pro',
        quantity: 1,
        price: 150000,
        line_id: 1,
        line_extension_amount: 150000,
        unit_code: 'EA',
      },
    ],
    sourceItems: [
      {
        id: 'item-1',
        line_id: 1,
        product_id: 'prod-1',
      },
    ],
    ...overrides,
  };
}

describe('buildInvoiceReceiptOrder', () => {
  it('propagates billing_company_name alongside customer_name and balance', () => {
    const result = buildInvoiceReceiptOrder(createBaseInput());

    expect(result.billing_company_name).toBe('Access Bank Limited');
    expect(result.customer_name).toBe('Ada Okafor');
    expect(result.balance).toBe(100000);
    expect(result.shipping_address).toEqual({
      address_line1: '14 Allen Avenue',
      city: 'Ikeja',
      state: 'Lagos',
      postal_code: undefined,
      country: 'NG',
    });
    expect(result.items[0]).toMatchObject({
      id: 'item-1',
      line_id: 1,
      product_id: 'prod-1',
      product_name: 'iPhone 16 Pro',
      price: 150000,
    });
  });

  it('rejects corrupted pinned payment history', () => {
    const input = createBaseInput({
      payments: [
        { amount: -100, status: 'completed', transaction_type: 'payment' },
      ],
    });
    expect(() => buildInvoiceReceiptOrder(input)).toThrow(
      'Invalid pinned invoice payment'
    );
  });

  it('normalizes missing billing_company_name to null', () => {
    const result = buildInvoiceReceiptOrder(
      createBaseInput({
        order: {
          created_at: '2026-12-01T10:00:00.000Z',
          billing_company_name: undefined,
        },
      })
    );

    expect(result.billing_company_name).toBeNull();
    expect(result.payment_status).toBe('unpaid');
  });
});
