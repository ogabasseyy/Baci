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
  });
});
