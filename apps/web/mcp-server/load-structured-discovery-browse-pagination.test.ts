import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { loadStructuredDiscoveryCandidates } from './load-structured-discovery-candidates';
import { structuredCandidateTestSupport } from './structured-candidate-test-support';

const { productRows } = structuredCandidateTestSupport;

describe('loadStructuredDiscoveryCandidates browse pagination & SQL active provenance', () => {
  it('handles real search_products_browse rows that omit status while rejecting defensive non-active rows and paginating on raw RPC page length', async () => {
    // Real `search_products_browse` RETURNS TABLE omits `status` (`undefined`).
    const page1OmittedStatus = productRows(
      Array.from({ length: 98 }, (_, index) => `p1-omitted-${index}`)
    ).map(({ status: _omitted, ...row }) => row);
    const page1NonActive = [
      ...productRows(['p1-arch-1']).map((row) => ({
        ...row,
        status: 'archived',
      })),
      ...productRows(['p1-malformed-1']).map((row) => ({
        ...row,
        status: false as unknown as string,
      })),
    ];
    const page2OmittedStatus = productRows(['p2-omitted-1', 'p2-omitted-2']).map(
      ({ status: _omitted, ...row }) => row
    );
    const allRpcRows = [
      ...page1OmittedStatus,
      ...page1NonActive,
      ...page2OmittedStatus,
    ];

    const rpc = vi.fn(
      async (_name: string, args: { p_limit: number; p_offset: number }) => ({
        data: allRpcRows.slice(args.p_offset, args.p_offset + args.p_limit),
        error: null,
      })
    );

    const result = await loadStructuredDiscoveryCandidates({
      merchantId: 'merchant-1',
      supabase: { rpc } as unknown as SupabaseClient,
    });

    expect(rpc).toHaveBeenCalledTimes(2);
    expect(result.truncated).toBe(false);
    expect(result.products).toHaveLength(100);
    expect(result.products.every((row) => row.status === 'active')).toBe(true);
    expect(result.products.slice(-2).map((row) => row.id)).toEqual([
      'p2-omitted-1',
      'p2-omitted-2',
    ]);
    expect(result.browseActivePublishedIds?.has('p1-arch-1')).toBe(false);
    expect(result.browseActivePublishedIds?.has('p1-malformed-1')).toBe(false);
    expect(result.browseActivePublishedIds?.has('p1-omitted-0')).toBe(true);
    expect(result.browseActivePublishedIds?.has('p2-omitted-1')).toBe(true);
  });

  it('verifies the latest checked-in public.search_products_browse SQL migration enforces active product and published/platform-admin merchant predicates', () => {
    const migrationsDir = join(process.cwd(), '../../supabase/migrations');
    const latestBrowseMigration = readdirSync(migrationsDir)
      .filter((file) => file.endsWith('.sql'))
      .sort()
      .filter((file) =>
        readFileSync(join(migrationsDir, file), 'utf8').includes(
          'CREATE OR REPLACE FUNCTION public.search_products_browse('
        )
      )
      .at(-1);

    expect(latestBrowseMigration).toBeDefined();
    const sql = readFileSync(
      join(migrationsDir, latestBrowseMigration as string),
      'utf8'
    );
    expect(sql).toMatch(/AND\s+p\.status\s*=\s*'active'/i);
    expect(sql).toMatch(/m\.is_published/i);
    expect(sql).toMatch(/m\.is_platform_admin/i);
  });
});
