import { describe, expect, it } from 'vitest';
import {
  classifyStatusColumns,
  classifyZohoStatus,
  readSuppressionReason,
} from './zoho-contact-csv-status';

describe('Zoho contact status', () => {
  it('uses the strongest suppression from all known status columns', () => {
    expect(
      classifyStatusColumns(['Active', 'Unsubscribed', 'Spam complaint'], '')
    ).toBe('spam_complaint');
    expect(classifyStatusColumns(['Subscribed', 'Active'], '')).toBe('active');
  });

  it('keeps temporary delivery failures distinct from permanent bounces', () => {
    expect(classifyZohoStatus('Bounced', 'Hard Bounce')).toBe('hard_bounce');
    expect(classifyZohoStatus('Bounced', 'Soft Bounce')).toBe('unsubscribed');
    expect(classifyZohoStatus('Active', '')).toBe('active');
  });

  it('fails closed on unknown suppression labels and keeps invalid addresses suppressed', () => {
    expect(readSuppressionReason('invalid', 2)).toBe('manual');
    expect(readSuppressionReason('spam_complaint', 3)).toBe('spam_complaint');
    expect(() => readSuppressionReason('active', 4)).toThrow(
      'Invalid suppression reason on CSV row 4'
    );
  });
});
