import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { createPublishedMcpMerchantResolver } from './resolve-published-mcp-merchant-id';

function makeMerchantSupabase({
  merchantResult,
  visibilityResult = { data: true, error: null },
}: {
  merchantResult: {
    data: Record<string, unknown> | null;
    error: { message: string } | null;
  };
  visibilityResult?: {
    data: boolean | null;
    error: { message: string } | null;
  };
}) {
  const single = vi.fn(async () => merchantResult);
  const eq = vi.fn(() => ({ single }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  const rpc = vi.fn(async () => visibilityResult);
  return {
    supabase: { from, rpc } as unknown as SupabaseClient,
    select,
    single,
    rpc,
  };
}

describe('createPublishedMcpMerchantResolver', () => {
  it('caches slug->id lookup within TTL while re-verifying visibility on every call so unpublishing takes effect immediately', async () => {
    const published = makeMerchantSupabase({
      merchantResult: { data: { id: 'm-pub' }, error: null },
      visibilityResult: { data: true, error: null },
    });
    const resolvePublished = createPublishedMcpMerchantResolver({
      supabase: published.supabase,
      slug: 'ogabassey',
    });

    await expect(resolvePublished()).resolves.toBe('m-pub');
    await expect(resolvePublished()).resolves.toBe('m-pub');
    expect(published.single).toHaveBeenCalledTimes(1);
    expect(published.select).toHaveBeenCalledWith('id');
    expect(published.rpc).toHaveBeenCalledTimes(2);
    expect(published.rpc).toHaveBeenCalledWith(
      'storefront_search_merchant_is_visible',
      { p_merchant_id: 'm-pub' }
    );

    published.rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(resolvePublished()).resolves.toBeNull();
  });

  it('returns null fail-closed when the merchant is hidden or the visibility RPC errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const unpublished = makeMerchantSupabase({
        merchantResult: { data: { id: 'm-draft' }, error: null },
        visibilityResult: { data: false, error: null },
      });
      const resolveUnpublished = createPublishedMcpMerchantResolver({
        supabase: unpublished.supabase,
        slug: 'draft-store',
      });
      await expect(resolveUnpublished()).resolves.toBeNull();

      const errored = makeMerchantSupabase({
        merchantResult: { data: { id: 'm-err' }, error: null },
        visibilityResult: { data: null, error: { message: 'rpc unavailable' } },
      });
      const resolveErrored = createPublishedMcpMerchantResolver({
        supabase: errored.supabase,
        slug: 'err-store',
      });
      await expect(resolveErrored()).resolves.toBeNull();
    } finally {
      errorSpy.mockRestore();
    }
  });
});
