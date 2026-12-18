import { describe, expect, it } from 'vitest';
import {
  computeProformaInvoiceDueAt,
  DEFAULT_PROFORMA_INVOICE_DUE_DAYS,
  formatCalendarDateInTimeZone,
  formatProformaDueDateLabel,
  isProformaInvoiceDueDays,
  normalizeProformaInvoiceDueDays,
  PROFORMA_INVOICE_DUE_DAY_OPTIONS,
  PROFORMA_INVOICE_DUE_DAY_PRESETS,
  parseCalendarDateString,
  resolveProformaInvoiceDueAtFromCalendarDate,
} from './proforma-invoice-due-date';

describe('proforma-invoice-due-date', () => {
  it('exposes the canonical 1, 3, 7, and 14 day presets with 14 as default', () => {
    expect(PROFORMA_INVOICE_DUE_DAY_OPTIONS).toEqual([1, 3, 7, 14]);
    expect(DEFAULT_PROFORMA_INVOICE_DUE_DAYS).toBe(14);
    expect(PROFORMA_INVOICE_DUE_DAY_PRESETS.map((p) => p.days)).toEqual([
      1, 3, 7, 14,
    ]);
  });

  it('validates and normalizes proforma due day values', () => {
    expect(isProformaInvoiceDueDays(1)).toBe(true);
    expect(isProformaInvoiceDueDays(3)).toBe(true);
    expect(isProformaInvoiceDueDays(7)).toBe(true);
    expect(isProformaInvoiceDueDays(14)).toBe(true);
    expect(isProformaInvoiceDueDays(0)).toBe(false);
    expect(isProformaInvoiceDueDays(5)).toBe(false);
    expect(isProformaInvoiceDueDays(30)).toBe(false);
    expect(isProformaInvoiceDueDays('7')).toBe(false);

    expect(normalizeProformaInvoiceDueDays(3)).toBe(3);
    expect(normalizeProformaInvoiceDueDays(undefined)).toBe(14);
    expect(normalizeProformaInvoiceDueDays(99)).toBe(14);
  });

  it('parses valid YYYY-MM-DD calendar dates and rejects invalid ones', () => {
    expect(parseCalendarDateString('2026-12-09')).toEqual({
      year: 2026,
      month: 12,
      day: 9,
    });
    expect(parseCalendarDateString('2026-02-30')).toBeNull();
    expect(parseCalendarDateString('not-a-date')).toBeNull();
    expect(parseCalendarDateString(null)).toBeNull();
  });

  it('computes due timestamps and Lagos calendar dates consistently across UTC midnight', () => {
    // 2026-12-06T23:30:00Z is 2026-12-07 00:30 WAT in Africa/Lagos.
    const lateUtcIssue = new Date('2026-12-06T23:30:00.000Z');
    const dueAt = computeProformaInvoiceDueAt(lateUtcIssue, 1);

    expect(dueAt.toISOString()).toBe('2026-12-07T23:30:00.000Z');
    expect(formatCalendarDateInTimeZone(dueAt)).toBe('2026-12-08');
    expect(formatProformaDueDateLabel(dueAt)).toBe('8 Dec 2026');

    // Resolving the stored Lagos calendar date restores the exact due-at timestamp.
    const resolved = resolveProformaInvoiceDueAtFromCalendarDate(
      lateUtcIssue,
      '2026-12-08'
    );
    expect(resolved?.toISOString()).toBe('2026-12-07T23:30:00.000Z');
  });

  it('returns null when stored payment_due_date is missing or invalid', () => {
    const issue = new Date('2026-12-06T14:00:00.000Z');
    expect(resolveProformaInvoiceDueAtFromCalendarDate(issue, null)).toBeNull();
    expect(
      resolveProformaInvoiceDueAtFromCalendarDate(issue, 'invalid')
    ).toBeNull();
  });
});
