import { describe, expect, it } from 'vitest';
import {
  generateAssuranceInspectionReminderEmail,
  generateAssuranceInspectionReminderText,
} from './assurance-inspection-reminder';

describe('assurance-inspection-reminder email template', () => {
  const baseData = {
    mode: 'retake' as const,
    customerName: 'Seyi Bello',
    policyNumber: 'MCA-4410',
    deviceLabel: 'MacBook Pro M3',
    merchantName: 'Ogabassey',
    assuranceUrl: 'https://ogabassey.com/account/assurance',
    inspectionUrl: 'https://inspect.mycover.ai/retry/4410',
    supportEmail: 'support@ogabassey.com',
  };

  it('renders retake prompt with direct verification link', () => {
    const html = generateAssuranceInspectionReminderEmail(baseData);

    expect(html).toContain('Video Verification Retake Needed');
    expect(html).toContain('Retake Video Verification');
    expect(html).toContain('https://inspect.mycover.ai/retry/4410');
    expect(html).toContain('MCA-4410');
  });

  it('renders completed confirmation without asking for retake', () => {
    const html = generateAssuranceInspectionReminderEmail({
      ...baseData,
      mode: 'completed',
    });
    const text = generateAssuranceInspectionReminderText({
      ...baseData,
      mode: 'pending',
    });

    expect(html).toContain('Device Verified &amp; Claim-Ready');
    expect(html).not.toContain('Retake Video Verification');
    expect(text).toContain('https://inspect.mycover.ai/retry/4410');
  });
});
