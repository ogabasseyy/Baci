import { describe, expect, it } from 'vitest';
import { generateReceiptHtml } from './generate-receipt-html';
import { receiptTestFactory } from './receipt-test-factory';

const { createReceiptMerchant, createReceiptOrder } = receiptTestFactory;

describe('generateReceiptHtml layout', () => {
  it('keeps the receipt frame without printing missing optional fields', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({ shipping_fee: 0, tax_amount: 0 }),
      createReceiptMerchant(),
      { documentKind: 'receipt' }
    );

    expect(html).toContain('class="billing-document"');
    expect(html).not.toContain('<span>Shipping</span>');
    expect(html).not.toContain('<span>VAT</span>');
    expect(html).not.toContain('>Warranty Policy</a>');
  });

  it('shows only the selected safe policy links on a receipt', () => {
    const order = createReceiptOrder({ payment_status: 'paid' });
    const merchant = createReceiptMerchant();
    const receiptPolicyLinks = {
      warranty: 'https://example.com/warranty',
      returns: 'javascript:alert(1)',
    };

    const receipt = generateReceiptHtml(order, merchant, {
      documentKind: 'receipt',
      receiptPolicyLinks,
    });
    expect(receipt).toContain(
      'href="https://example.com/warranty">Warranty Policy'
    );
    expect(receipt).not.toContain('>Return Policy</a>');

    const invoice = generateReceiptHtml(order, merchant, {
      documentKind: 'invoice',
      receiptPolicyLinks,
    });
    expect(invoice).not.toContain('>Warranty Policy</a>');
    expect(generateReceiptHtml(order, merchant)).not.toContain(
      '>Warranty Policy</a>'
    );
  });

  it('keeps paid invoice and receipt labels distinct and prints the buyer phone below the address', () => {
    const order = createReceiptOrder({
      payment_method: 'invoice',
      customer_phone: '  +2348000000123  ',
      shipping_address: { address_line1: '1 Example Avenue', city: 'Ikeja' },
    });
    const merchant = createReceiptMerchant();
    const invoice = generateReceiptHtml(order, merchant, {
      documentKind: 'invoice',
    });
    const receipt = generateReceiptHtml(order, merchant, {
      documentKind: 'receipt',
    });
    expect(invoice).toContain('<div class="doc-title">Invoice</div>');
    expect(invoice).toContain('<div class="info-label">Invoice Info</div>');
    expect(invoice).not.toContain('Receipt Info');
    expect(receipt).toContain('<div class="doc-title">Receipt</div>');
    expect(receipt).toContain('<div class="info-label">Receipt Info</div>');
    expect(receipt).not.toContain('Invoice Info');
    expect(receipt).not.toContain('<div class="info-name">Invoice</div>');
    expect(receipt).toContain('<div class="info-name">Verified</div>');
    for (const html of [invoice, receipt]) {
      expect(html).toMatch(
        /1 Example Avenue[\s\S]*Ikeja[\s\S]*Phone: \+2348000000123/
      );
    }
    const withoutPhone = generateReceiptHtml(
      { ...order, customer_phone: ' ' },
      merchant
    );
    expect(withoutPhone).not.toContain('Phone:');
  });

  it('highlights the total on a paid receipt and the balance on an unpaid invoice', () => {
    const merchant = createReceiptMerchant();
    const paid = generateReceiptHtml(createReceiptOrder(), merchant);
    const unpaid = generateReceiptHtml(
      createReceiptOrder({
        payment_status: 'unpaid',
        amount_paid: 0,
        balance: 500000,
      }),
      merchant,
      { documentKind: 'proforma' }
    );

    expect(paid).toContain(
      'class="sum-row sum-total sum-highlight"><span>Total</span>'
    );
    expect(unpaid).toContain(
      'class="sum-row sum-due sum-highlight"><span>Balance Due</span>'
    );
  });

  it('renders each merchant registration number once in the header', () => {
    const html = generateReceiptHtml(
      createReceiptOrder(),
      createReceiptMerchant({
        cac_rc_number: 'RC123456',
        tax_identification_number: '2522599781276',
      })
    );

    const header = html
      .split('<div class="header">')[1]
      ?.split('<div class="doc-meta">')[0];
    for (const detail of ['RC: RC123456', 'TIN: 2522599781276']) {
      expect(header).toContain(detail);
      expect(html.split(detail)).toHaveLength(2);
    }
  });

  it('renders an explicit proforma kind as a proforma invoice, not a commercial invoice', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        payment_method: 'invoice',
        payment_status: 'unpaid',
      }),
      createReceiptMerchant({
        support_email: 'support@example.com',
        social_media: { instagram: 'example.shop', tiktok: 'exampleshop' },
        cac_rc_number: 'SAMPLE-RC',
        tax_identification_number: 'SAMPLE-TIN',
      }),
      {
        documentKind: 'proforma',
        proformaPolicyLinks: {
          terms: 'https://shop.example.com/terms',
          returns: 'https://shop.example.com/returns',
        },
      }
    );

    expect(html).toContain('<div class="doc-title">Proforma Invoice</div>');
    expect(html).toContain('Proforma Info');
    expect(html).toContain('End of items');
    expect(html).toContain(
      'href="https://shop.example.com/terms">Terms &amp; Conditions</a>'
    );
    expect(html).toContain(
      'href="https://shop.example.com/returns">Return Policy</a>'
    );
    expect(html).toMatch(/<thead><tr><td>\s*<div class="header">/);
    expect(html).toMatch(
      /<tfoot><tr><td><div class="billing-page-end">\s*<div class="footer-area">[\s\S]*Powered by Baci[\s\S]*<\/tfoot>/
    );
    const footer = html.split('<tfoot>')[1]?.split('</tfoot>')[0];
    for (const detail of [
      'mailto:support@example.com',
      '@example.shop',
      '@exampleshop',
      'Terms &amp; Conditions',
      'Return Policy',
    ]) {
      expect(footer).toContain(detail);
    }
    expect(footer).not.toContain('SAMPLE-RC');
    expect(footer).not.toContain('SAMPLE-TIN');
    expect(html).not.toContain('<div class="doc-title">Invoice</div>');
  });

  it('retains the merchant terms text when only the proforma return link is available', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({ payment_status: 'unpaid' }),
      createReceiptMerchant({ pages: { terms: 'Merchant terms sample' } }),
      {
        documentKind: 'proforma',
        proformaPolicyLinks: { returns: 'https://shop.example.com/returns' },
      }
    );
    expect(html).toContain('Merchant terms sample');
    expect(html).toContain('href="https://shop.example.com/returns"');
  });

  it('does not guess proforma policy links from the storefront URL', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({ payment_status: 'unpaid' }),
      createReceiptMerchant(),
      { documentKind: 'proforma', storeUrl: 'https://shop.example.com' }
    );

    expect(html).not.toContain('https://shop.example.com/terms');
    expect(html).not.toContain('https://shop.example.com/returns');
  });

  it('keeps the commercial invoice title when no proforma kind is passed', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        payment_method: 'invoice',
        payment_status: 'unpaid',
      }),
      createReceiptMerchant()
    );

    expect(html).toContain('<div class="doc-title">Invoice</div>');
    expect(html).not.toContain('Proforma Invoice');
  });

  it('renders a paid order as a receipt even with a stale proforma kind', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        payment_method: 'invoice',
        payment_status: 'paid',
      }),
      createReceiptMerchant(),
      { documentKind: 'proforma' }
    );

    expect(html).toContain('<div class="doc-title">Receipt</div>');
    expect(html).not.toContain('Proforma Invoice');
  });
});
