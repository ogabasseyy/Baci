import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  parseImportEmailContactsArgs,
  runImportEmailContacts,
} from './import-email-contacts';

const MERCHANT_ID = '3bc72679-c0f7-4db4-9054-6a4a4a95a498';

describe('parseImportEmailContactsArgs', () => {
  it('parses repeated --file flags, defaults to dry-run, and validates UUID', () => {
    expect(
      parseImportEmailContactsArgs(['--file', 'a.csv', '--file', 'b.csv'])
    ).toEqual({
      files: ['a.csv', 'b.csv'],
      merchantId: MERCHANT_ID,
      apply: false,
    });

    expect(() => parseImportEmailContactsArgs([])).toThrow(/At least one/);
    expect(() =>
      parseImportEmailContactsArgs(['--file', 'a.csv', '--merchant-id', 'bad'])
    ).toThrow(/Invalid --merchant-id/);
  });
});

describe('runImportEmailContacts', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('audits contacts in dry-run mode without touching Supabase', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baci-zoho-csv-'));
    tempDirs.push(dir);
    const csvPath = join(dir, 'contacts.csv');
    writeFileSync(
      csvPath,
      [
        'Contact Email,Status',
        'ada@example.com,Active',
        'bounced@example.com,Bounced',
      ].join('\n')
    );

    const report = await runImportEmailContacts({
      argv: ['--file', csvPath],
    });

    expect(report.mode).toBe('dry-run');
    expect(report.summary.uniqueActive).toBe(1);
    expect(report.summary.uniqueSuppressed).toBe(1);
  });

  it('writes suppressions and eligible subscribers in --apply mode while skipping DB-suppressed emails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baci-zoho-csv-apply-'));
    tempDirs.push(dir);
    const csvPath = join(dir, 'contacts.csv');
    writeFileSync(
      csvPath,
      [
        'Contact Email,Status',
        'ada@example.com,Active',
        'already-suppressed@example.com,Active',
        'bounced@example.com,Bounced',
      ].join('\n')
    );

    const inserts: unknown[] = [];
    const upserts: unknown[] = [];

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'email_suppressions') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({ data: [], error: null }),
              }),
              or: () => ({
                in: async () => ({
                  data: [{ email: 'already-suppressed@example.com' }],
                  error: null,
                }),
              }),
            }),
            insert: async (rows: unknown[]) => {
              inserts.push(...rows);
              return { error: null };
            },
          };
        }
        if (table === 'newsletter_subscribers') {
          return {
            upsert: async (rows: unknown[]) => {
              upserts.push(...rows);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      }),
    } as unknown as SupabaseClient;

    const report = await runImportEmailContacts({
      argv: ['--file', csvPath, '--apply'],
      supabase,
    });

    expect(report.mode).toBe('apply');
    expect(report.applied).toEqual({
      suppressionsInserted: 1,
      suppressionsUpdated: 0,
      subscribersUpserted: 1,
      skippedAlreadySuppressedInDb: 1,
    });
    expect(inserts).toHaveLength(1);
    expect(upserts).toEqual([
      expect.objectContaining({
        email: 'ada@example.com',
        merchant_id: MERCHANT_ID,
        status: 'subscribed',
        source: 'import',
      }),
    ]);
  });
});
