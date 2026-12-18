import { describe, expect, it } from 'vitest';
import {
  generateAssuranceClaimUpdateEmail,
  generateAssuranceClaimUpdateText,
} from './assurance-claim-update';

describe('assurance-claim-update email template', () => {
  const baseData = {
    status: 'offer_sent' as const,
    customerName: 'Ngozi Eze',
    policyNumber: 'MCA-7788',
    deviceLabel: 'iPhone 15 Pro',
    stageLabel: 'Offer Sent',
    comment: 'Offer of NGN 180,000 ready for confirmation',
    merchantName: 'Ogabassey',
    assuranceUrl: 'https://ogabassey.com/account/assurance',
    claimUrl: 'https://claim.mycover.ai/offer/7788',
    supportEmail: 'support@ogabassey.com',
  };

  it('renders offer_sent action callout, adjuster comment, and claim CTA', () => {
    const html = generateAssuranceClaimUpdateEmail(baseData);

    expect(html).toContain('Review Your Claim Settlement Offer');
    expect(html).toContain('Offer of NGN 180,000 ready for confirmation');
    expect(html).toContain('https://claim.mycover.ai/offer/7788');
    expect(html).toContain('Review Claim Offer');
  });

  it('escapes HTML notes and renders plain text fallback for paid status', () => {
    const html = generateAssuranceClaimUpdateEmail({
      ...baseData,
      status: 'paid',
      comment: '<b>Settled</b>',
    });
    const text = generateAssuranceClaimUpdateText({
      ...baseData,
      status: 'paid',
    });

    expect(html).toContain('&lt;b&gt;Settled&lt;/b&gt;');
    expect(text).toContain('MCA-7788');
    expect(text).toContain('Offer Sent');
  });
});
