import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ensurePermission } from '@/lib/merchant-server';

const { mockGetUser, mockSupabase } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockSupabase: { auth: { getUser: vi.fn() } } as {
    auth: { getUser: unknown };
  },
}));

vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@/lib/merchant-server', () => ({
  ensurePermission: vi.fn(),
  MerchantAuthenticationRequiredError: class MerchantAuthenticationRequiredError extends Error {},
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => mockSupabase,
}));

const { getStorefrontSearchReadiness } = await import(
  './get-storefront-search-readiness'
);

describe('getStorefrontSearchReadiness', () => {
  beforeEach(() => {
    Object.assign(mockSupabase, { auth: { getUser: mockGetUser } });
    mockGetUser.mockReset();
    vi.mocked(ensurePermission).mockReset();
  });

  it('rejects a caller-supplied merchant id that differs from the authorized merchant', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    });
    vi.mocked(ensurePermission).mockResolvedValue({
      merchant: { id: 'merchant-1' },
    } as never);

    await expect(getStorefrontSearchReadiness('merchant-2')).rejects.toThrow(
      'Merchant mismatch'
    );
  });

  it('loads variant media when determining which products are missing public images', async () => {
    const calls: Array<{ table: string; columns: string; operation?: string }> =
      [];
    const createTerminal = (table: string, columns: string) => {
      const result =
        table === 'merchants'
          ? {
              data: {
                business_name: 'Zorvexa',
                is_published: true,
                slug: 'zorvexa',
                custom_domain: null,
                site_description: 'Store description',
                site_tagline: null,
                support_email: 'support@zorvexa.example',
                support_phone: null,
                trust_profile: {},
              },
              error: null,
            }
          : { count: 0, error: null };
      const terminal = Object.assign(Promise.resolve(result), {
        eq: () => terminal,
        is: (column: string) => {
          calls.push({ table, columns, operation: `is:${column}` });
          return terminal;
        },
        or: (filter: string) => {
          calls.push({ table, columns, operation: `or:${filter}` });
          return terminal;
        },
        order: (column: string) => {
          calls.push({ table, columns, operation: `order:${column}` });
          return terminal;
        },
        range: (from: number, to: number) => {
          calls.push({ table, columns, operation: `range:${from}-${to}` });
          return terminal;
        },
        maybeSingle: () => terminal,
      });
      return terminal;
    };
    Object.assign(mockSupabase, {
      auth: { getUser: mockGetUser },
      from: (table: string) => ({
        select: (columns: string) => {
          calls.push({ table, columns });
          return createTerminal(table, columns);
        },
      }),
    });
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    });
    vi.mocked(ensurePermission).mockResolvedValue({
      merchant: { id: 'merchant-1' },
    } as never);

    await getStorefrontSearchReadiness('merchant-1');

    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'products',
        columns:
          'images, product_variants!product_variants_product_id_fkey(primary_image, images, is_inventory_anchor, is_active, status, deleted_at, archived_at)',
      })
    );
    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'products',
        operation: 'order:id',
      })
    );
    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'products',
        operation: 'range:0-249',
      })
    );
  });

  it('uses the authorized custom domain without projecting it from merchants', async () => {
    const selections: string[] = [];
    const terminalFor = (table: string, columns: string) => {
      const result =
        table === 'merchants' && columns.includes('custom_domain')
          ? {
              data: null,
              error: {
                message: 'column merchants.custom_domain does not exist',
              },
            }
          : table === 'merchants'
            ? {
                data: {
                  business_name: 'Zorvexa',
                  is_published: true,
                  slug: 'zorvexa',
                  site_description: 'Store description',
                  site_tagline: null,
                  support_email: 'support@zorvexa.example',
                  support_phone: null,
                  trust_profile: {},
                },
                error: null,
              }
            : { count: 0, error: null };
      const terminal = Object.assign(Promise.resolve(result), {
        eq: () => terminal,
        or: () => terminal,
        order: () => terminal,
        range: () => terminal,
        maybeSingle: () => terminal,
      });
      return terminal;
    };
    Object.assign(mockSupabase, {
      auth: { getUser: mockGetUser },
      from: (table: string) => ({
        select: (columns: string) => {
          selections.push(columns);
          return terminalFor(table, columns);
        },
      }),
    });
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    });
    vi.mocked(ensurePermission).mockResolvedValue({
      merchant: { id: 'merchant-1', custom_domain: 'shop.zorvexa.example' },
    } as never);

    await expect(getStorefrontSearchReadiness('merchant-1')).resolves.toEqual(
      expect.any(Object)
    );

    expect(
      selections.some((columns) => columns.includes('custom_domain'))
    ).toBe(false);
  });

  it('surfaces a bounded database count failure instead of presenting it as ready', async () => {
    const terminalFor = (table: string) => {
      const result =
        table === 'merchants'
          ? {
              data: {
                business_name: 'Zorvexa',
                is_published: true,
                slug: 'zorvexa',
                custom_domain: null,
                site_description: 'Store description',
                site_tagline: null,
                support_email: 'support@zorvexa.example',
                support_phone: null,
                trust_profile: {},
              },
              error: null,
            }
          : { count: null, error: { message: 'catalog unavailable' } };
      const terminal = Object.assign(Promise.resolve(result), {
        eq: () => terminal,
        or: () => terminal,
        order: () => terminal,
        range: () => terminal,
        maybeSingle: () => terminal,
      });
      return terminal;
    };
    Object.assign(mockSupabase, {
      auth: { getUser: mockGetUser },
      from: (table: string) => ({ select: () => terminalFor(table) }),
    });
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    });
    vi.mocked(ensurePermission).mockResolvedValue({
      merchant: { id: 'merchant-1' },
    } as never);

    await expect(getStorefrontSearchReadiness('merchant-1')).rejects.toThrow(
      'catalog unavailable'
    );
  });

  it('does not invent a canonical URL when bounded merchant identity lacks a slug', async () => {
    const terminalFor = (table: string) => {
      const result =
        table === 'merchants'
          ? {
              data: {
                business_name: 'Zorvexa',
                is_published: true,
                slug: null,
                custom_domain: null,
                site_description: 'Store description',
                site_tagline: null,
                support_email: 'support@zorvexa.example',
                support_phone: null,
                trust_profile: {},
              },
              error: null,
            }
          : { count: 0, error: null };
      const terminal = Object.assign(Promise.resolve(result), {
        eq: () => terminal,
        or: () => terminal,
        order: () => terminal,
        range: () => terminal,
        maybeSingle: () => terminal,
      });
      return terminal;
    };
    Object.assign(mockSupabase, {
      auth: { getUser: mockGetUser },
      from: (table: string) => ({ select: () => terminalFor(table) }),
    });
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    });
    vi.mocked(ensurePermission).mockResolvedValue({
      merchant: { id: 'merchant-1' },
    } as never);

    await expect(
      getStorefrontSearchReadiness('merchant-1')
    ).resolves.toMatchObject({
      tier: 'blocked',
      blockers: [{ code: 'home_not_indexable' }],
    });
  });

  it('flags blank or generic Official Online Store site titles and clears custom titles', async () => {
    const runWithTitle = async (siteTitle: string | null) => {
      const terminalFor = (table: string) => {
        const result =
          table === 'merchants'
            ? {
                data: {
                  business_name: 'Zorvexa',
                  is_published: true,
                  slug: 'zorvexa',
                  site_title: siteTitle,
                  site_description: 'Store description',
                  site_tagline: null,
                  support_email: 'support@zorvexa.example',
                  support_phone: null,
                  trust_profile: {},
                },
                error: null,
              }
            : table === 'products' || table === 'categories'
              ? { data: [], count: 0, error: null }
              : { count: 0, error: null };
        const terminal = Object.assign(Promise.resolve(result), {
          eq: () => terminal,
          or: () => terminal,
          order: () => terminal,
          range: () => terminal,
          maybeSingle: () => terminal,
        });
        return terminal;
      };
      Object.assign(mockSupabase, {
        auth: { getUser: mockGetUser },
        from: (table: string) => ({ select: () => terminalFor(table) }),
      });
      mockGetUser.mockResolvedValue({
        data: { user: { id: 'user-1' } },
        error: null,
      });
      vi.mocked(ensurePermission).mockResolvedValue({
        merchant: { id: 'merchant-1' },
      } as never);

      return getStorefrontSearchReadiness('merchant-1');
    };

    const blankReadiness = await runWithTitle('');
    expect(blankReadiness.improvements).toContainEqual({
      code: 'missing_custom_site_title',
      href: '/dashboard/settings#storefront-profile',
    });

    const genericReadiness = await runWithTitle(
      'Zorvexa - Official Online Store'
    );
    expect(genericReadiness.improvements).toContainEqual({
      code: 'missing_custom_site_title',
      href: '/dashboard/settings#storefront-profile',
    });

    const customReadiness = await runWithTitle(
      'Zorvexa — Handcrafted Leather Bags & Accessories'
    );
    expect(
      customReadiness.improvements.some(
        (item) => item.code === 'missing_custom_site_title'
      )
    ).toBe(false);
  });
});
