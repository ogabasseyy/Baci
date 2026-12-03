import { describe, expect, it } from 'vitest';
import { generateReceiptHtml } from './generate-receipt-html';
import { receiptTestFactory } from './receipt-test-factory';

const { createReceiptMerchant, createReceiptOrder } = receiptTestFactory;

describe('generateReceiptHtml', () => {
  it('uses the selected transaction date instead of the creation date', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        created_at: '2026-09-12T10:40:00.000Z',
        transaction_date: '2026-03-05T00:00:00.000Z',
      }),
      createReceiptMerchant()
    );

    expect(html).toContain('5 Mar 2026');
    expect(html).not.toContain('12 Sep 2026');
  });

  it('renders XOF receipt amounts as whole francs (zero-decimal currency)', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({ currency: 'XOF' }),
      createReceiptMerchant()
    );

    // 500000 XOF groups with a narrow no-break space and carries no
    // fictitious fraction digits (legacy receipts forced 2).
    expect(html).toContain('500\u202F000');
    expect(html).not.toContain('500\u202F000,00');
  });

  it('uses the persisted calendar date for a midnight-offset manual order', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        created_at: '2026-09-12T10:00:00.000Z',
        transaction_date: '2026-03-04T23:30:00.000Z',
        invoice_issue_date: null,
      }),
      createReceiptMerchant()
    );

    expect(html).toContain('5 Mar 2026');
    expect(html).not.toContain('12 Sep 2026');
  });

  it('renders a persisted issue date without the Lagos transaction time', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        created_at: '2026-09-12T10:00:00.000Z',
        transaction_date: '2026-03-04T23:30:00.000Z',
        invoice_issue_date: '2026-03-04',
      }),
      createReceiptMerchant()
    );

    // 23:30 UTC is midnight in Lagos but still 4 March in Accra; the legal
    // issue date must not be paired with the differently zoned transaction
    // time.
    expect(html).toContain('<div class="doc-date">4 Mar 2026</div>');
    expect(html).not.toContain('00:30');
  });

  it('does not double-escape merchant names in the logo fallback', () => {
    const html = generateReceiptHtml(
      createReceiptOrder(),
      createReceiptMerchant({
        business_name: "A&B's Phones",
      })
    );

    expect(html).toContain('A&amp;B&#039;s Phones');
    expect(html).not.toContain('A&amp;amp;B');
    expect(html).not.toContain('&amp;#039;');
  });

  it('does not emit unsafe brand colors into receipt styles', () => {
    const html = generateReceiptHtml(
      createReceiptOrder(),
      createReceiptMerchant({
        brand_colors: {
          accent: 'rgb(12, 34, 56);}</style><script>alert(2)</script><style>',
          background: '#ffffff',
          primary: '#111827;}</style><script>alert(1)</script><style>',
        },
      })
    );

    expect(html).not.toContain('</style><script>');
    expect(html).not.toContain('alert(1)');
    expect(html).not.toContain('alert(2)');
  });

  it('escapes QR image data URIs before rendering', () => {
    const html = generateReceiptHtml(
      createReceiptOrder(),
      createReceiptMerchant(),
      {
        qrCodeDataUri: 'data:image/png;base64,abc" onerror="alert(1)',
      }
    );

    expect(html).not.toContain(
      'src="data:image/png;base64,abc" onerror="alert(1)"'
    );
    expect(html).toContain(
      'src="data:image/png;base64,abc&quot; onerror=&quot;alert(1)"'
    );
  });

  it('renders the support email as the receipt contact email', () => {
    const html = generateReceiptHtml(
      createReceiptOrder(),
      createReceiptMerchant({ support_email: 'support@shop.example' })
    );

    expect(html).toContain('mailto:support@shop.example');
  });

  it.each([
    'imported',
    'bank_transfer',
    'transfer',
  ])('labels %s paid receipt payment methods as bank transfer', (paymentMethod) => {
    const html = generateReceiptHtml(
      createReceiptOrder({ payment_method: paymentMethod }),
      createReceiptMerchant()
    );

    expect(html).toContain('Bank Transfer');
    expect(html).not.toContain(`<div class="info-name">${paymentMethod}</div>`);
    expect(html).not.toContain('Verified imported payment');
  });

  it('labels unpaid receipt payment methods as pending', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        payment_method: 'card',
        payment_status: 'pending',
      }),
      createReceiptMerchant()
    );

    expect(html).toContain('Pending');
    expect(html).not.toContain('<div class="info-name">card</div>');
  });

  it('includes postal code and country in the customer address block', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        shipping_address: {
          address_line1: '12 Admiralty Way',
          city: 'Lekki',
          state: 'Lagos',
          postal_code: '100001',
          country: 'Nigeria',
        },
      }),
      createReceiptMerchant()
    );

    expect(html).toContain('12 Admiralty Way');
    expect(html).toContain('Lekki, Lagos');
    expect(html).toContain('100001');
    expect(html).toContain('Nigeria');
  });

  it('does not duplicate country when the imported full address already contains it', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        shipping_address: {
          address_line1: '10 Marina, Lagos, Nigeria',
          city: 'Lagos',
          state: 'Lagos',
          country: 'NG',
        },
      }),
      createReceiptMerchant()
    );

    expect(html.match(/Nigeria/g) ?? []).toHaveLength(1);
    expect(html).not.toContain('<div>NG</div>');
  });

  it('renders standalone Nigerian country codes as Nigeria', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        shipping_address: {
          address_line1: '12 Admiralty Way',
          country: 'NG',
        },
      }),
      createReceiptMerchant()
    );

    expect(html).toContain('Nigeria');
    expect(html).not.toContain('<div>NG</div>');
  });

  it('does not suppress short country codes found inside address words', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        shipping_address: {
          address_line1: '10 Georgia Street',
          country: 'GE',
        },
      }),
      createReceiptMerchant()
    );

    expect(html).toContain('10 Georgia Street');
    expect(html).toContain('<div>GE</div>');
  });

  it.each([
    null,
    '   ',
  ])('labels paid receipt payment method %s as verified', (paymentMethod) => {
    const html = generateReceiptHtml(
      createReceiptOrder({ payment_method: paymentMethod }),
      createReceiptMerchant()
    );

    expect(html).toContain('<div class="info-name">Verified</div>');
  });

  it('never leaks the private account email onto the receipt', () => {
    // With no support email and no business name, the receipt must not fall
    // back to `merchant.email` (the private login address) for either the
    // contact line or the store-name header.
    const html = generateReceiptHtml(
      createReceiptOrder(),
      createReceiptMerchant({
        business_name: '',
        legal_entity_name: null,
        email: 'owner-private@gmail.com',
        support_email: null,
      })
    );

    expect(html).not.toContain('owner-private@gmail.com');
  });

  it('embeds the Inter Naira WOFF2 subset for U+20A6 so Naira renders without external font fetches', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({ currency: 'NGN' }),
      createReceiptMerchant()
    );

    expect(html).toContain("font-family: 'Inter Naira'");
    expect(html).toContain('data:font/woff2;base64,');
    expect(html).toContain('unicode-range: U+20A6');
  });
});
