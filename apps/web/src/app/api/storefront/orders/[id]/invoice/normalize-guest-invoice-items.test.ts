import { itemizeReceiptAssurance } from '@baci/shared/receipt';
import { describe, expect, it } from 'vitest';
import { normalizeGuestInvoiceItems } from './normalize-guest-invoice-items';

describe('normalizeGuestInvoiceItems', () => {
  it.each([
    2000, 2100,
  ])('shows one VAT-free premium when the stored extension is %s', (extension) => {
    const items = normalizeGuestInvoiceItems([
      {
        name: 'Phone',
        quantity: 2,
        price: 1000,
        assurance_fee: 100,
        line_extension_amount: extension,
      },
    ]);

    expect(items).toMatchObject([
      { product_name: 'Phone', line_extension_amount: 2000 },
      {
        product_name: 'Ogabassey Assurance',
        line_extension_amount: 100,
        vat_category_code: 'O',
        vat_amount: 0,
      },
    ]);
  });

  it('does not duplicate the premium on a repeated document pass', () => {
    const itemized = normalizeGuestInvoiceItems([
      { name: 'Phone', quantity: 1, price: 1000, assurance_fee: 100 },
    ]);
    expect(itemizeReceiptAssurance(itemized)).toEqual(itemized);
  });

  it('lets a missing stored extension fall back to quantity times price', () => {
    const [item] = normalizeGuestInvoiceItems([
      { name: 'Phone', quantity: 2, price: 1000, line_extension_amount: null },
    ]);
    expect(item).not.toHaveProperty('line_extension_amount');
  });

  it('uses zero quantity without discarding stored amounts', () => {
    expect(
      normalizeGuestInvoiceItems([
        { name: 'Voided', quantity: 0, price: 1000 },
        {
          name: 'Missing quantity',
          price: 1000,
          assurance_fee: 100,
          line_extension_amount: 900,
        },
        { name: 'Phone', quantity: 1, price: 1000 },
      ])
    ).toMatchObject([
      { product_name: 'Voided', quantity: 0 },
      {
        product_name: 'Missing quantity',
        quantity: 0,
        line_extension_amount: 900,
      },
      { product_name: 'Phone', quantity: 1 },
      { product_name: 'Ogabassey Assurance', line_extension_amount: 100 },
    ]);
  });

  it('omits unrecorded Assurance and preserves an explicit negotiated line extension', () => {
    expect(
      normalizeGuestInvoiceItems([
        {
          name: 'Phone',
          quantity: 2,
          price: 1000,
          line_extension_amount: 1500,
        },
      ])
    ).toMatchObject([{ product_name: 'Phone', line_extension_amount: 1500 }]);
  });
});
