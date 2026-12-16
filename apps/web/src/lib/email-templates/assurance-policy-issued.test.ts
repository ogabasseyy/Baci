import { describe, expect, it } from 'vitest';
import {
  generateAssurancePolicyIssuedEmail,
  generateAssurancePolicyIssuedText,
} from './assurance-policy-issued';

describe('assurance-policy-issued email template', () => {
  const baseData = {
    customerName: 'Chidi Obi',
    policyNumber: 'MCA-9012',
    deviceLabel: 'Samsung Galaxy S24 Ultra',
    expiryDate: '2027-12-16',
    merchantName: 'Ogabassey',
    assuranceUrl: 'https://ogabassey.com/account/assurance',
    certificateUrl: 'https://mycover.ai/cert/9012.pdf',
    inspectionPending: true,
    inspectionUrl: 'https://inspect.mycover.ai/check/9012',
    supportEmail: 'support@ogabassey.com',
  };

  it('highlights video verification CTA when inspection is pending', () => {
    const html = generateAssurancePolicyIssuedEmail(baseData);

    expect(html).toContain('MCA-9012');
    expect(html).toContain('Samsung Galaxy S24 Ultra');
    expect(html).toContain('Complete Video Verification');
    expect(html).toContain('https://inspect.mycover.ai/check/9012');
    expect(html).toContain('Download Policy Certificate (PDF)');
  });

  it('renders issued hub CTA when inspection is not required', () => {
    const html = generateAssurancePolicyIssuedEmail({
      ...baseData,
      inspectionPending: false,
      inspectionUrl: null,
    });
    const text = generateAssurancePolicyIssuedText(baseData);

    expect(html).toContain('Open Ogabassey Assurance');
    expect(text).toContain('https://inspect.mycover.ai/check/9012');
    expect(text).toContain('https://ogabassey.com/account/assurance');
  });
});
