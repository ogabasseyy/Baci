import type { EmailSuppressionReason } from '@/lib/email-suppression';

export interface ParsedActiveContact {
  email: string;
  firstName?: string;
  lastName?: string;
}

export interface ParsedSuppressedContact {
  email: string;
  reason: EmailSuppressionReason;
}

export interface ZohoContactCsvSummary {
  totalRows: number;
  uniqueEmails: number;
  uniqueActive: number;
  uniqueSuppressed: number;
  suppressedByReason: Record<EmailSuppressionReason, number>;
  invalidCount: number;
  duplicatesRemoved: number;
  active: ParsedActiveContact[];
  suppressed: ParsedSuppressedContact[];
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SUPPRESSION_PRIORITY: Record<EmailSuppressionReason, number> = {
  unsubscribed: 1,
  manual: 2,
  spam_complaint: 3,
  hard_bounce: 4,
};

export function parseCsvRows(csvText: string): string[][] {
  const input = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"' && input[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[i + 1] === '\n') {
        i += 1;
      }
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) {
    rows.push(row);
  }
  return rows;
}

function normalizeHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_');
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  for (const candidate of candidates) {
    const idx = headers.indexOf(candidate);
    if (idx !== -1) return idx;
  }
  return -1;
}

const EXPLICIT_ACTIVE_STATUSES = new Set([
  'active',
  'subscribed',
  'confirmed',
  'valid',
  'ok',
]);

export function classifyZohoStatus(
  rawStatus: string,
  rawBounceType = ''
): EmailSuppressionReason | 'active' {
  const status = rawStatus.trim().toLowerCase();
  const bounce = rawBounceType.trim().toLowerCase();
  const combined = `${status} ${bounce}`.trim();
  if (!combined) return 'active';

  const isSoftBounce =
    bounce.includes('soft') ||
    bounce.includes('transient') ||
    status.includes('soft bounce') ||
    status.includes('soft_bounce');

  if (
    !isSoftBounce &&
    (combined.includes('hard bounce') ||
      combined.includes('hard_bounce') ||
      combined.includes('permanent') ||
      status.includes('bounced') ||
      status.includes('bounce') ||
      combined.includes('invalid'))
  ) {
    return 'hard_bounce';
  }
  if (
    combined.includes('spam') ||
    combined.includes('complaint') ||
    combined.includes('abuse')
  ) {
    return 'spam_complaint';
  }
  if (
    combined.includes('unsubscrib') ||
    combined.includes('not subscribed') ||
    combined.includes('not_subscribed') ||
    combined.includes('non-subscribed') ||
    combined.includes('non subscribed') ||
    combined.includes('unconfirmed') ||
    combined.includes('pending') ||
    combined.includes('do not mail') ||
    combined.includes('do-not-mail') ||
    combined.includes('do not email') ||
    combined.includes('opt out') ||
    combined.includes('opt-out') ||
    combined.includes('suppressed') ||
    combined.includes('inactive') ||
    combined.includes('cleaned')
  ) {
    return 'unsubscribed';
  }

  return EXPLICIT_ACTIVE_STATUSES.has(status || combined)
    ? 'active'
    : 'unsubscribed';
}

export function cleanZohoContactCsvs(
  csvInputs: string[]
): ZohoContactCsvSummary {
  const activeMap = new Map<string, ParsedActiveContact>();
  const suppressedMap = new Map<string, EmailSuppressionReason>();
  let totalRows = 0;
  let invalidCount = 0;
  let validRowsSeen = 0;

  for (const csvText of csvInputs) {
    const rows = parseCsvRows(csvText);
    if (rows.length < 2) continue;

    const headers = rows[0].map(normalizeHeader);
    const emailIdx = findColumnIndex(headers, [
      'contact_email',
      'email',
      'email_address',
      'e_mail',
    ]);
    if (emailIdx === -1) {
      throw new Error(
        `Missing email column in CSV headers: ${rows[0].join(', ')}`
      );
    }

    const firstNameIdx = findColumnIndex(headers, ['first_name', 'firstname']);
    const lastNameIdx = findColumnIndex(headers, ['last_name', 'lastname']);
    const statusIdx = findColumnIndex(headers, [
      'contact_status',
      'subscription_status',
      'status',
      'mailing_list_status',
    ]);
    const bounceTypeIdx = findColumnIndex(headers, ['bounce_type', 'bounce']);

    for (const cells of rows.slice(1)) {
      totalRows += 1;
      const email = (cells[emailIdx] ?? '').trim().toLowerCase();
      if (!email || !EMAIL_REGEX.test(email)) {
        invalidCount += 1;
        continue;
      }
      validRowsSeen += 1;

      const classification = classifyZohoStatus(
        statusIdx >= 0 ? (cells[statusIdx] ?? '') : '',
        bounceTypeIdx >= 0 ? (cells[bounceTypeIdx] ?? '') : ''
      );

      if (classification !== 'active') {
        activeMap.delete(email);
        const existingReason = suppressedMap.get(email);
        if (
          !existingReason ||
          SUPPRESSION_PRIORITY[classification] >
            SUPPRESSION_PRIORITY[existingReason]
        ) {
          suppressedMap.set(email, classification);
        }
        continue;
      }

      if (suppressedMap.has(email)) {
        continue;
      }

      const firstName =
        firstNameIdx >= 0
          ? cells[firstNameIdx]?.trim() || undefined
          : undefined;
      const lastName =
        lastNameIdx >= 0 ? cells[lastNameIdx]?.trim() || undefined : undefined;
      const existing = activeMap.get(email);
      activeMap.set(email, {
        email,
        firstName: existing?.firstName ?? firstName,
        lastName: existing?.lastName ?? lastName,
      });
    }
  }

  const suppressedByReason: Record<EmailSuppressionReason, number> = {
    hard_bounce: 0,
    spam_complaint: 0,
    unsubscribed: 0,
    manual: 0,
  };
  const suppressed: ParsedSuppressedContact[] = [];
  for (const [email, reason] of suppressedMap.entries()) {
    suppressedByReason[reason] += 1;
    suppressed.push({ email, reason });
  }

  const active = Array.from(activeMap.values());
  const uniqueEmails = active.length + suppressed.length;

  return {
    totalRows,
    uniqueEmails,
    uniqueActive: active.length,
    uniqueSuppressed: suppressed.length,
    suppressedByReason,
    invalidCount,
    duplicatesRemoved: Math.max(0, validRowsSeen - uniqueEmails),
    active,
    suppressed,
  };
}
