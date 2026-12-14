import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { loadStructuredDiscoveryCandidates } from './load-structured-discovery-candidates';
import { structuredCandidateTestSupport } from './structured-candidate-test-support';

const { productRows } = structuredCandidateTestSupport;

describe('loadStructuredDiscoveryCandidates browse pagination with non-active rows', () => {
  it('paginates on raw RPC page length so a full 100-row page containing non-active rows still fetches subsequent active pages', async () => {
    const page1Active = productRows(
      Array.from({ length: 98 }, (_, index) => `p1-active-${index}`)
    ).map((row) => ({ ...row, status: 'active' }));
    const page1Archived = productRows(['p1-arch-1', 'p1-arch-2']).map(
      (row) => ({ ...row, status: 'archived' })
    );
    const page2Active = productRows(['p2-active-1', 'p2-active-2']).map(
      (row) => ({ ...row, status: 'active' })
    );
    const allRpcRows = [...page1Active, ...page1Archived, ...page2Active];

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
    expect(result.products.slice(-2).map((row) => row.id)).toEqual([
      'p2-active-1',
      'p2-active-2',
    ]);
    expect(result.browseActivePublishedIds?.has('p1-arch-1')).toBe(false);
    expect(result.browseActivePublishedIds?.has('p2-active-1')).toBe(true);
  });
});
