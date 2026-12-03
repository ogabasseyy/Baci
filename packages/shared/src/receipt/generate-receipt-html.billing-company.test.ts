import { describe, expect, it } from 'vitest';
import { generateReceiptHtml } from './generate-receipt-html';
import { receiptTestFactory } from './receipt-test-factory';

describe('generateReceiptHtml billing_company_name ("Company for Customer")', () => {
  it('renders "{Company Name} for {Customer Name}" under Billed To when billing_company_name is set', () => {
    const html = generateReceiptHtml(
      receiptTestFactory.createReceiptOrder({
        billing_company_name: 'Access Bank Limited',
        customer_name: 'Ada Okafor',
      }),
      receiptTestFactory.createReceiptMerchant()
    );

    expect(html).toContain('<div class="info-name">Access Bank Limited</div>');
    expect(html).toContain(
      '<div class="info-for-customer">for Ada Okafor</div>'
    );
  });

  it('escapes HTML in billing_company_name and customer_name', () => {
    const html = generateReceiptHtml(
      receiptTestFactory.createReceiptOrder({
        billing_company_name: 'A & B <Bank> Ltd',
        customer_name: 'Ada "O"',
      }),
      receiptTestFactory.createReceiptMerchant()
    );

    expect(html).toContain(
      '<div class="info-name">A &amp; B &lt;Bank&gt; Ltd</div>'
    );
    expect(html).toContain(
      '<div class="info-for-customer">for Ada &quot;O&quot;</div>'
    );
  });

  it('renders only customer_name when billing_company_name is null or blank', () => {
    const html = generateReceiptHtml(
      receiptTestFactory.createReceiptOrder({
        billing_company_name: '   ',
        customer_name: 'Ada Okafor',
      }),
      receiptTestFactory.createReceiptMerchant()
    );

    expect(html).toContain('<div class="info-name">Ada Okafor</div>');
  });
});
