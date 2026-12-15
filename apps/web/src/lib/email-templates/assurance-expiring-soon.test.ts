import { describe, expect, it } from 'vitest';
import {
  generateAssuranceExpiringSoonEmail,
  generateAssuranceExpiringSoonText,
} from './assurance-expiring-soon';

describe('assurance-expiring-soon email template', () => {
  const sampleData = {
    customerName: 'Adeola Okafor',
    policyNumber: 'TESTACC/AR/12/2026/HQ/3793',
    deviceLabel: 'iPhone 16 Pro Max',
    expiryDate: '2026-12-20',
    daysRemaining: 14,
    merchantName: 'Ogabassey',
    assuranceUrl: 'https://ogabassey.com/account/assurance',
    supportEmail: 'support@ogabassey.com',
  };

  it('renders white-labeled HTML with escaped values and no MyCover copy', () => {
    const html = generateAssuranceExpiringSoonEmail(sampleData);
    expect(html).toContain('Ogabassey Assurance Expiring Soon');
    expect(html).toContain('in 14 days');
    expect(html).toContain('iPhone 16 Pro Max');
    expect(html).toContain('TESTACC/AR/12/2026/HQ/3793');
    expect(html).toContain('https://ogabassey.com/account/assurance');
    expect(html.toLowerCase()).not.toContain('mycover');
  });

  it('renders white-labeled plain-text summary without MyCover copy', () => {
    const text = generateAssuranceExpiringSoonText(sampleData);
    expect(text).toContain('expires in 14 days (2026-12-20)');
    expect(text).toContain('https://ogabassey.com/account/assurance');
    expect(text.toLowerCase()).not.toContain('mycover');
  });
});
