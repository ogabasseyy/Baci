import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyProductionEdgeServingState } from './publication-gate';
import type { TenantEdgeDescriptor } from './tenant-routing';

const TENANT: TenantEdgeDescriptor = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  merchantSlug: 'orbit-gadgets',
  mode: 'full-code',
  scriptName: 'sf_orbit_1',
  buildDigest: 'a'.repeat(64),
  claimedRoutes: ['/'],
  customDomain: 'orbit.example',
  edgeSwitchedAtMs: null,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('verifyProductionEdgeServingState', () => {
  it('fails closed when SUPABASE_ANON_KEY or SUPABASE_URL is missing, blocks unpublished merchants, and surfaces activeCustomDomain on disabled rollback', async () => {
    expect(
      await verifyProductionEdgeServingState({
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: undefined,
        tenant: TENANT,
        lookup: { hostKind: 'isolated', slug: 'orbit-gadgets' },
        signal: new AbortController().signal,
      })
    ).toEqual({ state: 'unavailable' });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(
        Response.json([{ custom_domain: 'orbit.example', edge_enabled: false }])
      )
      .mockResolvedValueOnce(
        Response.json([{ custom_domain: 'orbit.example', edge_enabled: true }])
      );

    expect(
      await verifyProductionEdgeServingState({
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon-key',
        tenant: TENANT,
        lookup: { hostKind: 'isolated', slug: 'orbit-gadgets' },
        signal: new AbortController().signal,
      })
    ).toEqual({ state: 'unpublished' });

    expect(
      await verifyProductionEdgeServingState({
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon-key',
        tenant: TENANT,
        lookup: { hostKind: 'custom-domain', hostname: 'orbit.example' },
        signal: new AbortController().signal,
      })
    ).toEqual({ state: 'disabled', activeCustomDomain: 'orbit.example' });

    expect(
      await verifyProductionEdgeServingState({
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon-key',
        tenant: TENANT,
        lookup: { hostKind: 'custom-domain', hostname: 'orbit.example' },
        signal: new AbortController().signal,
      })
    ).toEqual({ state: 'active' });
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    // Corrupt or throwing Cache API reads recover via live RPC and fail closed if RPC also rejects
    vi.stubGlobal('caches', {
      default: {
        match: async () => new Response('{corrupt-json', { status: 200 }),
        put: async () => undefined,
      },
    });
    fetchSpy.mockResolvedValueOnce(
      Response.json([{ custom_domain: 'orbit.example', edge_enabled: true }])
    );
    expect(
      await verifyProductionEdgeServingState({
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon-key',
        tenant: TENANT,
        lookup: { hostKind: 'isolated', slug: 'orbit-gadgets' },
        signal: new AbortController().signal,
      })
    ).toEqual({ state: 'active' });

    vi.stubGlobal('caches', {
      default: {
        match: async () => {
          throw new Error('cache match failed');
        },
        put: async () => undefined,
      },
    });
    fetchSpy
      .mockResolvedValueOnce(
        Response.json([{ custom_domain: 'orbit.example', edge_enabled: true }])
      )
      .mockRejectedValueOnce(new Error('supabase down'));
    expect(
      await verifyProductionEdgeServingState({
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon-key',
        tenant: TENANT,
        lookup: { hostKind: 'isolated', slug: 'orbit-gadgets' },
        signal: new AbortController().signal,
      })
    ).toEqual({ state: 'active' });
    expect(
      await verifyProductionEdgeServingState({
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon-key',
        tenant: TENANT,
        lookup: { hostKind: 'isolated', slug: 'orbit-gadgets' },
        signal: new AbortController().signal,
      })
    ).toEqual({ state: 'unavailable' });
    vi.unstubAllGlobals();
  });

  it('authorizes active secondary custom domains returned in active_domains while rejecting deactivated domains', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json([
        {
          custom_domain: 'orbit.example',
          active_domains: ['orbit.example', 'shop.orbit.example'],
          edge_enabled: true,
        },
      ])
    );

    expect(
      await verifyProductionEdgeServingState({
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon-key',
        tenant: { ...TENANT, customDomain: 'shop.orbit.example' },
        lookup: { hostKind: 'custom-domain', hostname: 'shop.orbit.example' },
        signal: new AbortController().signal,
      })
    ).toEqual({ state: 'active' });

    expect(
      await verifyProductionEdgeServingState({
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon-key',
        tenant: { ...TENANT, customDomain: 'retired.orbit.example' },
        lookup: {
          hostKind: 'custom-domain',
          hostname: 'retired.orbit.example',
        },
        signal: new AbortController().signal,
      })
    ).toEqual({ state: 'unpublished' });

    // Custom domain whose R2 descriptor still carries the pre-rename slug resolves by p_merchant_id and returns resolvedMerchantSlug
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      Response.json([
        {
          custom_domain: 'orbit.example',
          active_domains: ['orbit.example'],
          edge_enabled: false,
          merchant_slug: 'orbit-renamed',
        },
      ])
    );
    expect(
      await verifyProductionEdgeServingState({
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon-key',
        tenant: TENANT,
        lookup: { hostKind: 'custom-domain', hostname: 'orbit.example' },
        signal: new AbortController().signal,
      })
    ).toEqual({
      state: 'disabled',
      activeCustomDomain: 'orbit.example',
      resolvedMerchantSlug: 'orbit-renamed',
    });
  });

  it('enforces the 5s serving-state TTL in code even if Cache API retains expired entries across unpublish', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-07T12:00:00.000Z'));
      let cachedEntry: Response | undefined;
      vi.stubGlobal('caches', {
        default: {
          match: async () => cachedEntry?.clone(),
          put: async (_req: Request, res: Response) => {
            cachedEntry = res.clone();
          },
        },
      });
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          Response.json([
            { custom_domain: 'orbit.example', edge_enabled: true },
          ])
        )
        .mockResolvedValueOnce(Response.json([]));

      // T=0s: populates cache with active state
      expect(
        await verifyProductionEdgeServingState({
          supabaseUrl: 'https://example.supabase.co',
          supabaseAnonKey: 'anon-key',
          tenant: TENANT,
          lookup: { hostKind: 'isolated', slug: 'orbit-gadgets' },
          signal: new AbortController().signal,
        })
      ).toEqual({ state: 'active' });
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // T=3s (within 5s TTL): serves cached active state without extra RPC
      vi.setSystemTime(new Date('2026-12-07T12:00:03.000Z'));
      expect(
        await verifyProductionEdgeServingState({
          supabaseUrl: 'https://example.supabase.co',
          supabaseAnonKey: 'anon-key',
          tenant: TENANT,
          lookup: { hostKind: 'isolated', slug: 'orbit-gadgets' },
          signal: new AbortController().signal,
        })
      ).toEqual({ state: 'active' });
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // T=6s (past 5s TTL) after merchant unpublishes: treats non-evicted Cache API entry as stale and returns unpublished (404)
      vi.setSystemTime(new Date('2026-12-07T12:00:06.000Z'));
      expect(
        await verifyProductionEdgeServingState({
          supabaseUrl: 'https://example.supabase.co',
          supabaseAnonKey: 'anon-key',
          tenant: TENANT,
          lookup: { hostKind: 'isolated', slug: 'orbit-gadgets' },
          signal: new AbortController().signal,
        })
      ).toEqual({ state: 'unpublished' });
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      // Fail-closed revocation guarantee: when an active Cache API entry expires (>5s) and Supabase RPC fails, returns 'unavailable' (502) rather than serving expired cached authority
      vi.setSystemTime(new Date('2026-12-07T12:00:12.000Z'));
      fetchSpy
        .mockResolvedValueOnce(
          Response.json([
            { custom_domain: 'orbit.example', edge_enabled: true },
          ])
        )
        .mockResolvedValueOnce(new Response('bad gateway', { status: 503 }))
        .mockRejectedValueOnce(new Error('network timeout'));
      expect(
        await verifyProductionEdgeServingState({
          supabaseUrl: 'https://example.supabase.co',
          supabaseAnonKey: 'anon-key',
          tenant: TENANT,
          lookup: { hostKind: 'isolated', slug: 'orbit-gadgets' },
          signal: new AbortController().signal,
        })
      ).toEqual({ state: 'active' });

      vi.setSystemTime(new Date('2026-12-07T12:00:18.000Z'));
      expect(
        await verifyProductionEdgeServingState({
          supabaseUrl: 'https://example.supabase.co',
          supabaseAnonKey: 'anon-key',
          tenant: TENANT,
          lookup: { hostKind: 'isolated', slug: 'orbit-gadgets' },
          signal: new AbortController().signal,
        })
      ).toEqual({ state: 'unavailable' });
      expect(
        await verifyProductionEdgeServingState({
          supabaseUrl: 'https://example.supabase.co',
          supabaseAnonKey: 'anon-key',
          tenant: TENANT,
          lookup: { hostKind: 'isolated', slug: 'orbit-gadgets' },
          signal: new AbortController().signal,
        })
      ).toEqual({ state: 'unavailable' });

      // Preview host deployed while published (`requirePublishedState: true`) revokes to unpublished (404) within 5s when merchant unpublishes, explicit pre-launch draft previews (`requirePublishedState: false`) remain active until merchant deletion, and preview descriptors missing `requirePublishedState` fail closed
      const previewLookup = {
        hostKind: 'preview' as const,
        slug: 'orbit-gadgets',
        previewBuildPrefix: 'a'.repeat(12),
        previewHostLabel: `orbit-gadgets--${'a'.repeat(12)}`,
      };
      expect(
        await verifyProductionEdgeServingState({
          supabaseUrl: 'https://example.supabase.co',
          supabaseAnonKey: 'anon-key',
          tenant: TENANT,
          lookup: previewLookup,
          signal: new AbortController().signal,
        })
      ).toEqual({ state: 'unpublished' });
      vi.setSystemTime(new Date('2026-12-07T12:01:00.000Z'));
      fetchSpy
        .mockResolvedValueOnce(Response.json([{ is_published: true }]))
        .mockResolvedValueOnce(Response.json([{ is_published: false }]))
        .mockResolvedValueOnce(Response.json([]));
      expect(
        await verifyProductionEdgeServingState({
          supabaseUrl: 'https://example.supabase.co',
          supabaseAnonKey: 'anon-key',
          tenant: { ...TENANT, requirePublishedState: true },
          lookup: previewLookup,
          signal: new AbortController().signal,
        })
      ).toEqual({ state: 'active' });

      vi.setSystemTime(new Date('2026-12-07T12:01:06.000Z'));
      expect(
        await verifyProductionEdgeServingState({
          supabaseUrl: 'https://example.supabase.co',
          supabaseAnonKey: 'anon-key',
          tenant: { ...TENANT, requirePublishedState: true },
          lookup: previewLookup,
          signal: new AbortController().signal,
        })
      ).toEqual({ state: 'unpublished' });
      expect(
        await verifyProductionEdgeServingState({
          supabaseUrl: 'https://example.supabase.co',
          supabaseAnonKey: 'anon-key',
          tenant: { ...TENANT, requirePublishedState: false },
          lookup: previewLookup,
          signal: new AbortController().signal,
        })
      ).toEqual({ state: 'active' });

      vi.setSystemTime(new Date('2026-12-07T12:01:12.000Z'));
      expect(
        await verifyProductionEdgeServingState({
          supabaseUrl: 'https://example.supabase.co',
          supabaseAnonKey: 'anon-key',
          tenant: { ...TENANT, requirePublishedState: false },
          lookup: previewLookup,
          signal: new AbortController().signal,
        })
      ).toEqual({ state: 'unpublished' });
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
