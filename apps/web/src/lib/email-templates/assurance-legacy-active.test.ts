import { describe, expect, it } from 'vitest';
import {
  generateAssuranceLegacyActiveEmail,
  generateAssuranceLegacyActiveText,
} from './assurance-legacy-active';

describe('assurance-legacy-active email template', () => {
  const baseData = {
    customerName: 'Tunde Adeyemi',
    policyNumber: 'MCA-LEG-001',
    deviceLabel: 'iPhone 15 Pro Max',
    expiryDate: '2027-05-01',
    merchantName: 'Ogabassey',
    assuranceUrl: 'https://ogabassey.com/account/assurance',
    supportEmail: 'support@ogabassey.com',
  };

  it('renders escaped HTML with policy number, device, and CTA', () => {
    const html = generateAssuranceLegacyActiveEmail({
      ...baseData,
      customerName: '<script>Tunde</script>',
    });

    expect(html).toContain('&lt;script&gt;Tunde&lt;/script&gt;');
    expect(html).toContain('MCA-LEG-001');
    expect(html).toContain('iPhone 15 Pro Max');
    expect(html).toContain('https://ogabassey.com/account/assurance');
  });

  it('renders plain text fallback with policy details and hub URL', () => {
    const text = generateAssuranceLegacyActiveText(baseData);

    expect(text).toContain('MCA-LEG-001');
    expect(text).toContain('iPhone 15 Pro Max');
    expect(text).toContain('https://ogabassey.com/account/assurance');
  });
});
