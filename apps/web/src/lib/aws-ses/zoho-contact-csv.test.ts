import { describe, expect, it } from 'vitest';
import { cleanZohoContactCsvs, parseCsvRows } from './zoho-contact-csv';

describe('parseCsvRows', () => {
  it('handles UTF-8 BOM, CRLF, quoted commas, and escaped quotes', () => {
    const csv =
      '\uFEFF"Contact Email","First Name","Contact Status"\r\n' +
      '"ada@example.com","Ada ""The Boss""",Active\r\n' +
      '"bob@example.com","Bob, Jr.",Unsubscribed\r\n';

    expect(parseCsvRows(csv)).toEqual([
      ['Contact Email', 'First Name', 'Contact Status'],
      ['ada@example.com', 'Ada "The Boss"', 'Active'],
      ['bob@example.com', 'Bob, Jr.', 'Unsubscribed'],
    ]);
  });
});

describe('cleanZohoContactCsvs', () => {
  it('normalizes emails, deduplicates, drops invalid rows, and lets suppressions override active rows', () => {
    const activeCsv = [
      'Contact Email,First Name,Last Name,Status',
      'Ada@Example.com,Ada,Okafor,Subscribed',
      'ada@example.com,,Okafor,Active',
      'bounce-user@example.com,Bounce,User,Active',
      'not-an-email,Bad,Row,Active',
    ].join('\n');

    const suppressedCsv = [
      'Email Address,Subscription Status,Bounce Type',
      'bounce-user@example.com,Bounced,Hard Bounce',
      'spam-user@example.com,Spam Complaint,',
      'unsub-user@example.com,Do-Not-Mail,',
      'unsub-user@example.com,Active,',
    ].join('\n');

    const result = cleanZohoContactCsvs([activeCsv, suppressedCsv]);

    expect(result.totalRows).toBe(8);
    expect(result.invalidCount).toBe(1);
    expect(result.uniqueActive).toBe(1);
    expect(result.uniqueSuppressed).toBe(3);
    expect(result.duplicatesRemoved).toBe(3);
    expect(result.suppressedByReason).toEqual({
      hard_bounce: 1,
      spam_complaint: 1,
      unsubscribed: 1,
      manual: 0,
    });
    expect(result.active).toEqual([
      { email: 'ada@example.com', firstName: 'Ada', lastName: 'Okafor' },
    ]);
    expect(result.suppressed).toEqual([
      { email: 'bounce-user@example.com', reason: 'hard_bounce' },
      { email: 'spam-user@example.com', reason: 'spam_complaint' },
      { email: 'unsub-user@example.com', reason: 'unsubscribed' },
    ]);
  });

  it('excludes Not Subscribed and unconfirmed contacts from active imports', () => {
    const csv = [
      'Email,Contact Status',
      'opted-in@example.com,Active',
      'not-sub@example.com,Not Subscribed',
      'pending@example.com,Unconfirmed',
    ].join('\n');

    const result = cleanZohoContactCsvs([csv]);
    expect(result.active).toEqual([{ email: 'opted-in@example.com' }]);
    expect(result.uniqueSuppressed).toBe(2);
  });

  it('keeps suppression-master rows out of active imports', () => {
    const suppressions = [
      'email,reason,source',
      'opt-out@example.com,unsubscribed,export',
      'bounce@example.com,hard_bounce,export',
      'invalid@example.com,invalid,export',
      'complaint@example.com,spam_complaint,export',
    ].join('\n');
    const audience = 'email,first_name\nopt-out@example.com,Ada';

    const result = cleanZohoContactCsvs([audience, suppressions]);

    expect(result.active).toEqual([]);
    expect(result.suppressed).toEqual([
      { email: 'opt-out@example.com', reason: 'unsubscribed' },
      { email: 'bounce@example.com', reason: 'hard_bounce' },
      { email: 'invalid@example.com', reason: 'manual' },
      { email: 'complaint@example.com', reason: 'spam_complaint' },
    ]);
  });

  it('rejects blank or unrecognized suppression reasons', () => {
    for (const reason of ['', 'unknown_reason']) {
      expect(() =>
        cleanZohoContactCsvs([`email,reason\nsuppressed@example.com,${reason}`])
      ).toThrow('Invalid suppression reason on CSV row 2');
    }
  });

  it('honors opt-outs in any recognized status column', () => {
    const csv = [
      'Email,Contact Status,Mailing List Status',
      'opt-out@example.com,Active,Unsubscribed',
      'okay@example.com,Active,Subscribed',
    ].join('\n');

    const result = cleanZohoContactCsvs([csv]);

    expect(result.active).toEqual([{ email: 'okay@example.com' }]);
    expect(result.suppressed).toEqual([
      { email: 'opt-out@example.com', reason: 'unsubscribed' },
    ]);
  });

  it('throws when no recognizable email column exists', () => {
    expect(() => cleanZohoContactCsvs(['Name,Status\nAda,Active'])).toThrow(
      /Missing email column/i
    );
  });
});
