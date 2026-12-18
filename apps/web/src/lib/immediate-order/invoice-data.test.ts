import { describe, expect, it } from 'vitest';
import { buildImmediatePeppolInvoiceData } from './invoice-data';

type InvoiceInput = Parameters<typeof buildImmediatePeppolInvoiceData>[0];

function baseInput(): InvoiceInput {
  return {
    customerEmail: 'buyer@example.com',
    customerName: 'Ada Buyer',
    fulfillment: null,
    items: [
      {
        id: 'item-1',
        product_id: 'p1',
        name: 'Phone',
        price: 20000,
        quantity: 1,
        has_assurance: false,
      },
    ],
    merchant: { business_name: 'Test Store' },
    order: { currency: 'NGN', tax_amount: 0, discount_amount: 0 },
    orderNumber: 'BAC-001',
    orderShippingFee: 1500,
    orderSubtotal: 20000,
    orderTotal: 21500,
    paymentAccount: null,
    shippingAddress: {
      address: '12 Market St',
      city: 'Lagos',
      state: 'Lagos',
    },
  } as never;
}

describe('buildImmediatePeppolInvoiceData', () => {
  it('builds line items with extension amounts and NGN default', () => {
    const invoice = buildImmediatePeppolInvoiceData(baseInput());

    expect(invoice.items).toHaveLength(1);
    expect(invoice.items[0]).toMatchObject({
      line_id: 1,
      quantity: 1,
      line_extension_amount: 20000,
    });
    expect(invoice.currency).toBe('NGN');
  });

  it.each([
    undefined,
    null,
    20000,
    20800,
  ])('itemizes Assurance once with stored extension %s', (extension) => {
    const input = baseInput();
    const invoice = buildImmediatePeppolInvoiceData({
      ...input,
      items: [
        {
          ...input.items[0],
          has_assurance: true,
          assurance_fee: 800,
          line_extension_amount: extension,
        },
      ],
      merchant: {
        ...input.merchant,
        vat_registration_status: 'registered',
        vat_rate: 7.5,
      },
      order: { currency: 'NGN', tax_amount: 1612.5, discount_amount: 0 },
      orderSubtotal: 20800,
      orderTotal: 23912.5,
    });

    expect(invoice.items.map((item) => item.line_extension_amount)).toEqual([
      20000, 800,
    ]);
    expect(invoice.items[1]).toMatchObject({
      name: 'Ogabassey Assurance',
      vat_category_code: 'O',
    });
    expect(invoice.tax_subtotals).toMatchObject([
      { vat_category_code: 'S', taxable_amount: 21500, tax_amount: 1612.5 },
      { vat_category_code: 'O', taxable_amount: 800, tax_amount: 0 },
    ]);
    expect(invoice.tax_exclusive_amount).toBe(22300);
  });

  it('keeps the stamped order currency and computes exclusive totals', () => {
    const invoice = buildImmediatePeppolInvoiceData({
      ...baseInput(),
      order: { currency: 'KES', tax_amount: 0, discount_amount: 0 },
    });

    expect(invoice.currency).toBe('KES');
    expect(invoice.tax_exclusive_amount).toBe(21500);
  });
});
