export const PROFORMA_INVOICE_DUE_DAY_OPTIONS = [1, 3, 7, 14] as const;

export const DEFAULT_PROFORMA_INVOICE_DUE_DAYS = 14 as const;

export const PROFORMA_INVOICE_TIME_ZONE = 'Africa/Lagos';

export type ProformaInvoiceDueDays =
  (typeof PROFORMA_INVOICE_DUE_DAY_OPTIONS)[number];

export interface ProformaInvoiceDueDayPreset {
  readonly days: ProformaInvoiceDueDays;
  readonly label: string;
}

export const PROFORMA_INVOICE_DUE_DAY_PRESETS: readonly ProformaInvoiceDueDayPreset[] =
  [
    { days: 1, label: '1 day' },
    { days: 3, label: '3 days' },
    { days: 7, label: '7 days' },
    { days: 14, label: '14 days' },
  ] as const;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isProformaInvoiceDueDays(
  value: unknown
): value is ProformaInvoiceDueDays {
  return (
    typeof value === 'number' &&
    (PROFORMA_INVOICE_DUE_DAY_OPTIONS as readonly number[]).includes(value)
  );
}

export function normalizeProformaInvoiceDueDays(
  value: unknown
): ProformaInvoiceDueDays {
  return isProformaInvoiceDueDays(value)
    ? value
    : DEFAULT_PROFORMA_INVOICE_DUE_DAYS;
}

export function parseCalendarDateString(
  value: string | null | undefined
): { year: number; month: number; day: number } | null {
  if (!value) return null;
  const match = value.trim().match(CALENDAR_DATE_PATTERN);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));

  if (
    !Number.isFinite(utcDate.getTime()) ||
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() + 1 !== month ||
    utcDate.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

export function formatCalendarDateInTimeZone(
  date: Date,
  timeZone: string = PROFORMA_INVOICE_TIME_ZONE
): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;

  if (!year || !month || !day) {
    return date.toISOString().slice(0, 10);
  }

  return `${year}-${month}-${day}`;
}

export function formatProformaDueDateLabel(
  date: Date,
  timeZone: string = PROFORMA_INVOICE_TIME_ZONE
): string {
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  });
}

export function computeProformaInvoiceDueAt(
  issueDate: Date,
  dueDays: ProformaInvoiceDueDays = DEFAULT_PROFORMA_INVOICE_DUE_DAYS
): Date {
  const normalizedDays = normalizeProformaInvoiceDueDays(dueDays);
  return new Date(issueDate.getTime() + normalizedDays * MS_PER_DAY);
}

/**
 * Resolves a stored `YYYY-MM-DD` `orders.payment_due_date` back to an exact
 * due-at `Date` anchored to `issueDate`'s time-of-day in `Africa/Lagos` (so
 * Paystack DVA `expires_at` gives a full N×24h window and formats to the exact
 * same Lagos calendar date on every PDF/preview surface).
 */
export function resolveProformaInvoiceDueAtFromCalendarDate(
  issueDate: Date,
  paymentDueDate: string | null | undefined,
  timeZone: string = PROFORMA_INVOICE_TIME_ZONE
): Date | null {
  const parsedDue = parseCalendarDateString(paymentDueDate);
  if (!parsedDue) return null;

  const issueCalendar = parseCalendarDateString(
    formatCalendarDateInTimeZone(issueDate, timeZone)
  );
  if (!issueCalendar || !Number.isFinite(issueDate.getTime())) {
    return new Date(
      Date.UTC(parsedDue.year, parsedDue.month - 1, parsedDue.day)
    );
  }

  const issueMidnightUtc = Date.UTC(
    issueCalendar.year,
    issueCalendar.month - 1,
    issueCalendar.day
  );
  const dueMidnightUtc = Date.UTC(
    parsedDue.year,
    parsedDue.month - 1,
    parsedDue.day
  );
  const dayDelta = Math.round((dueMidnightUtc - issueMidnightUtc) / MS_PER_DAY);

  if (dayDelta <= 0) {
    return new Date(
      Date.UTC(parsedDue.year, parsedDue.month - 1, parsedDue.day)
    );
  }

  return new Date(issueDate.getTime() + dayDelta * MS_PER_DAY);
}
