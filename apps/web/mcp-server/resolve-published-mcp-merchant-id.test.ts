import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { createPublishedMcpMerchantResolver } from './resolve-published-mcp-merchant-id';

function makeMerchantSupabase(
  result: {
    data: Record<string, unknown> | null;
    error: { message: string } | null;
  }
) {
  const single = vi.fn(async () => result);
  const eq = vi.fn(() => ({ single }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return {
    supabase: { from } as unknown as SupabaseClient,
    select,
    single,
  };
}

describe('createPublishedMcpMerchantResolver', () => {
  it('resolves published or platform-admin merchants and caches within TTL', async () => {
    const published = makeMerchantSupabase({
      data: { id: 'm-pub', is_published: true, is_platform_admin: false },
      error: null,
    });
    const resolvePublished = createPublishedMcpMerchantResolver({
      supabase: published.supabase,
      slug: 'ogabassey',
    });

    await expect(resolvePublished()).resolves.toBe('m-pub');
    await expect(resolvePublished()).resolves.toBe('m-pub');
    expect(published.single).toHaveBeenCalledTimes(1);
    expect(published.select).toHaveBeenCalledWith(
      'id, is_published, is_platform_admin'
    );

    const admin = makeMerchantSupabase({
      data: { id: 'm-admin', is_published: false, is_platform_admin: true },
      error: null,
    });
    const resolveAdmin = createPublishedMcpMerchantResolver({
      supabase: admin.supabase,
      slug: 'admin-store',
    });
    await expect(resolveAdmin()).resolves.toBe('m-admin');
  });

  it('returns null fail-closed when the merchant is unpublished or lacks verified publication', async () => {
    const unpublished = makeMerchantSupabase({
      data: { id: 'm-draft', is_published: false, is_platform_admin: false },
      error: null,
    });
    const resolveUnpublished = createPublishedMcpMerchantResolver({
      supabase: unpublished.supabase,
      slug: 'draft-store',
    });
    await expect(resolveUnpublished()).resolves.toBeNull();
  });
});
