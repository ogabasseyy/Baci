// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  parseImportEmailContactsArgs,
  runImportEmailContacts,
} from './import-email-contacts';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

async function writeTempCsv(filename: string, contents: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'import-email-contacts-'));
  tempDirs.push(dir);
  const filePath = join(dir, filename);
  await writeFile(filePath, contents, 'utf8');
  return filePath;
}

describe('import-email-contacts CLI', () => {
  it('validates CLI arguments and rejects missing files or invalid UUIDs', () => {
    expect(() => parseImportEmailContactsArgs([])).toThrow(
      'At least one --file <path.csv> argument is required'
    );
    expect(() =>
      parseImportEmailContactsArgs(['--file', 'a.csv', '--merchant-id', 'bad'])
    ).toThrow('Invalid --merchant-id UUID');

    const parsed = parseImportEmailContactsArgs([
      '--file',
      'wave1.csv',
      '--merchant-id',
      '6b5cb8a4-5575-456c-b936-8cdfae30db74',
      '--apply',
    ]);
    expect(parsed).toEqual({
      files: ['wave1.csv'],
      merchantId: '6b5cb8a4-5575-456c-b936-8cdfae30db74',
      apply: true,
    });
  });

  it('runs dry-run without touching Supabase and applies suppressions + subscribers on --apply', async () => {
    const csvPath = await writeTempCsv(
      'contacts.csv',
      [
        'Contact Email,Contact Status',
        'active@example.com,Subscribed',
        'optout@example.com,Unsubscribed',
        'pending@example.com,Unconfirmed',
      ].join('\n')
    );

    const dryRun = await runImportEmailContacts({
      argv: ['--file', csvPath],
    });
    expect(dryRun.mode).toBe('dry-run');
    expect(dryRun.summary.uniqueActive).toBe(1);
    expect(dryRun.summary.uniqueSuppressed).toBe(2);

    const insertedSuppressions: unknown[] = [];
    const upsertedSubscribers: unknown[] = [];
    const upsertOptions: unknown[] = [];

    const supabase = {
      rpc: async () => ({ data: [], error: null }),
      from: (table: string) => {
        if (table === 'email_suppressions') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({ data: [], error: null }),
              }),

            }),
            insert: async (rows: unknown[]) => {
              insertedSuppressions.push(...rows);
              return { error: null };
            },
          };
        }
        if (table === 'newsletter_subscribers') {
          return {
            upsert: async (rows: unknown[], options: unknown) => {
              upsertedSubscribers.push(...rows);
              upsertOptions.push(options);
              return { count: rows.length, error: null };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    } as unknown as SupabaseClient;

    const applied = await runImportEmailContacts({
      argv: [
        '--file',
        csvPath,
        '--merchant-id',
        '6b5cb8a4-5575-456c-b936-8cdfae30db74',
        '--apply',
      ],
      supabase,
    });

    expect(applied.mode).toBe('apply');
    expect(applied.applied).toEqual({
      suppressionsInserted: 2,
      suppressionsUpdated: 0,
      subscribersUpserted: 1,
      skippedAlreadySuppressedInDb: 0,
    });
    expect(insertedSuppressions).toHaveLength(2);
    expect(upsertedSubscribers).toHaveLength(1);
    expect(upsertOptions).toEqual([expect.objectContaining({ ignoreDuplicates: true })]);
  });

  it('propagates database errors during --apply', async () => {
    const csvPath = await writeTempCsv(
      'contacts.csv',
      ['Contact Email,Contact Status', 'optout@example.com,Unsubscribed'].join(
        '\n'
      )
    );

    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            in: async () => ({ data: null, error: { message: 'db offline' } }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    await expect(
      runImportEmailContacts({
        argv: ['--file', csvPath, '--apply'],
        supabase,
      })
    ).rejects.toThrow('Failed to query existing email_suppressions: db offline');
  });

  it('preserves existing permanent suppressions instead of downgrading to unsubscribed', async () => {
    const csvPath = await writeTempCsv(
      'contacts.csv',
      ['Contact Email,Contact Status', 'bounced@example.com,Unsubscribed'].join(
        '\n'
      )
    );
    const updatedRows: unknown[] = [];

    const supabase = {
      from: (table: string) => {
        if (table === 'email_suppressions') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({
                  data: [
                    {
                      id: 'sup-1',
                      email: 'bounced@example.com',
                      reason: 'hard_bounce',
                    },
                  ],
                  error: null,
                }),
              }),
            }),
            update: (values: unknown) => ({
              eq: async () => {
                updatedRows.push(values);
                return { error: null };
              },
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    } as unknown as SupabaseClient;

    const result = await runImportEmailContacts({
      argv: ['--file', csvPath, '--apply'],
      supabase,
    });

    expect(result.applied?.suppressionsUpdated).toBe(0);
    expect(updatedRows).toHaveLength(0);
  });
  it('preserves a permanent suppression recorded between the lookup and import update', async () => {
    const csvPath = await writeTempCsv(
      'contacts.csv',
      'Contact Email,Contact Status\nbounced@example.com,Unsubscribed'
    );
    let reason = 'unsubscribed';
    const reasonFilter = vi.fn(async (_column: string, _operator: string, values: string) => {
      if (values.includes(reason)) return { count: 0, error: null };
      reason = 'unsubscribed';
      return { count: 1, error: null };
    });
    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            in: async () => {
              const data = [{ id: 'sup-1', email: 'bounced@example.com', reason }];
              reason = 'hard_bounce';
              return { data, error: null };
            },
          }),
        }),
        update: () => ({ eq: () => ({ not: reasonFilter }) }),
      }),
    } as unknown as SupabaseClient;

    const result = await runImportEmailContacts({
      argv: ['--file', csvPath, '--apply'],
      supabase,
    });

    expect(reasonFilter).toHaveBeenCalledWith('reason', 'in', '(hard_bounce,spam_complaint,manual)');
    expect(reason).toBe('hard_bounce');
    expect(result.applied?.suppressionsUpdated).toBe(0);
  });

});
