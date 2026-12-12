import { describe, expect, it } from 'vitest';
import {
  generateSantaNonOpenerResendEmail,
  generateSantaWishDeniedBnplFollowUpEmail,
  generateSantaWishGrantedFollowUpEmail,
} from './santa-2026-followups';

describe('santa-2026-followups', () => {
  it('renders wish granted, BNPL fallback, and non-opener resend follow-ups', () => {
    const granted = generateSantaWishGrantedFollowUpEmail({
      customerName: 'Ada',
      productName: 'iPhone 16 Pro',
      approvedPrice: 1_500_000,
      originalPrice: 1_700_000,
    });
    expect(granted.html).toContain('SANTA APPROVED');
    expect(granted.text).toContain('iPhone 16 Pro');

    const bnpl = generateSantaWishDeniedBnplFollowUpEmail({
      customerName: 'Ada',
      productName: 'MacBook Air',
      sellingPrice: 1_000_000,
    });
    expect(bnpl.subject).toContain('₦300,000');

    const resend = generateSantaNonOpenerResendEmail({
      customerName: 'Ada',
      freshSubject: 'Still looking for a holiday upgrade?',
      campaignTitle: 'Santa 2026',
      headline: 'Santa Workshop is open',
      summary: 'Check out verified deals.',
    });
    expect(resend.subject).toBe('Still looking for a holiday upgrade?');
  });
});
