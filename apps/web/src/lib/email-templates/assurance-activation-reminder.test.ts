import { describe, expect, it } from 'vitest';
import {
  generateAssuranceActivationReminderEmail,
  generateAssuranceActivationReminderText,
} from './assurance-activation-reminder';

describe('assurance-activation-reminder email template', () => {
  const baseData = {
    cadence: 'day_2' as const,
    customerName: 'Amaka Nwosu',
    orderNumber: 'ORD-8821',
    deviceLabel: 'iPhone 16 Pro Max',
    merchantName: 'Ogabassey',
    assuranceUrl: 'https://ogabassey.com/account/assurance',
    supportEmail: 'support@ogabassey.com',
  };

  it('escapes HTML and includes order, device, and activation CTA', () => {
    const html = generateAssuranceActivationReminderEmail({
      ...baseData,
      customerName: 'Amaka <script>alert(1)</script>',
    });

    expect(html).not.toContain('<script>');
    expect(html).toContain('Amaka');
    expect(html).toContain('ORD-8821');
    expect(html).toContain('iPhone 16 Pro Max');
    expect(html).toContain('https://ogabassey.com/account/assurance');
    expect(html).toContain('Activate Protection Now');
  });

  it('renders urgent day_7 copy and plain text output', () => {
    const html = generateAssuranceActivationReminderEmail({
      ...baseData,
      cadence: 'day_7',
    });
    const text = generateAssuranceActivationReminderText({
      ...baseData,
      cadence: 'delivered',
    });

    expect(html).toContain('Action Required');
    expect(text).toContain('ORD-8821');
    expect(text).toContain('https://ogabassey.com/account/assurance');
  });
});
