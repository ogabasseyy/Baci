import { describe, expect, it } from 'vitest';
import {
  generatePayForMeRequestEmail,
  generatePayForMeRequestText,
} from './pay-for-me-request';

describe('pay-for-me-request email template', () => {
  it('renders escaped HTML and text without exposing requester PII', () => {
    const html = generatePayForMeRequestEmail({
      requesterName: 'Bassey Okon',
      payerName: 'Tunde <script>',
      note: 'Happy birthday & thanks!',
      orderNumber: 'ORD-1001',
      amountFormatted: '₦150,000',
      storeName: 'Ogabassey',
      payForMeLinkUrl:
        'https://ogabassey.com/pay-for-me/pfm_0123456789abcdef0123456789abcdef',
      items: [
        { name: 'iPhone 16 Pro', quantity: 1, priceFormatted: '₦150,000' },
      ],
      expiresAtLabel: '13 Dec 2026',
    });

    expect(html).toContain('Bassey O. wants you to pay for their order');
    expect(html).toContain('Pay in Full');
    expect(html).toContain('Pay in Installments');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('https://ogabassey.com/pay-for-me/pfm_');

    const text = generatePayForMeRequestText({
      requesterName: 'Bassey Okon',
      payerName: 'Tunde',
      note: 'Happy birthday',
      orderNumber: 'ORD-1001',
      amountFormatted: '₦150,000',
      storeName: 'Ogabassey',
      payForMeLinkUrl:
        'https://ogabassey.com/pay-for-me/pfm_0123456789abcdef0123456789abcdef',
      items: [
        { name: 'iPhone 16 Pro', quantity: 1, priceFormatted: '₦150,000' },
      ],
    });
    expect(text).toContain('Bassey O. wants you to pay');
    expect(text).toContain('Pay in Full or Pay in Installments');
  });
});
