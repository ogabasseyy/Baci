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
  });
});
