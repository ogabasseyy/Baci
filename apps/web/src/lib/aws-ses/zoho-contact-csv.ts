import type { EmailSuppressionReason } from '@/lib/email-suppression';
import {
  classifyStatusColumns,
  readSuppressionReason,
  STATUS_HEADERS,
  SUPPRESSION_PRIORITY,
} from './zoho-contact-csv-status';

export { classifyZohoStatus } from './zoho-contact-csv-status';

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
    const statusIndexes = headers.flatMap((header, index) =>
      STATUS_HEADERS.has(header) ? [index] : []
    );
    const bounceTypeIdx = findColumnIndex(headers, ['bounce_type', 'bounce']);
    const reasonIdx = headers.indexOf('reason');

    for (const [rowIndex, cells] of rows.slice(1).entries()) {
      totalRows += 1;
      const email = (cells[emailIdx] ?? '').trim().toLowerCase();
      if (!email || !EMAIL_REGEX.test(email)) {
        invalidCount += 1;
        continue;
      }
      validRowsSeen += 1;

      const classification =
        reasonIdx === -1
          ? classifyStatusColumns(
              statusIndexes.map((index) => cells[index] ?? ''),
              cells[bounceTypeIdx] ?? ''
            )
          : readSuppressionReason(cells[reasonIdx] ?? '', rowIndex + 2);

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
