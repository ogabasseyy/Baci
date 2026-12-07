// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { resolveAndVerifyBrokerRoutingContext } from './wfp-routing-context';

describe('resolveAndVerifyBrokerRoutingContext', () => {
  it('retains previousR2Domain when Supabase already reflects the new domain and rejects unowned custom domains', async () => {
    const r2Bytes = new TextEncoder().encode(
      JSON.stringify({
        customDomain: 'old-orbit.example',
        edgeSwitchedAt: '2026-12-06T00:00:00Z',
      })
    );
    const supabaseWithNewDomain = {
      rpc: async () => ({
        data: [
          {
            custom_domain: 'new-orbit.example',
            edge_enabled: true,
            edge_switched_at: '2026-12-10T00:00:00Z',
          },
        ],
        error: null,
      }),
    } as never as SupabaseClient;

    const resolved = await resolveAndVerifyBrokerRoutingContext({
      slugKey: 'routing/slugs/orbit.json',
      merchantSlug: 'orbit',
      requestedDomain: undefined,
      requestedSwitchedAt: undefined,
      getR2Object: async () => r2Bytes,
      supabase: supabaseWithNewDomain,
    });
    expect(resolved).toEqual({
      effectiveDomain: 'new-orbit.example',
      previousR2Domain: 'old-orbit.example',
      effectiveSwitchedAt: '2026-12-10T00:00:00.000Z',
    });

    await expect(
      resolveAndVerifyBrokerRoutingContext({
        slugKey: 'routing/slugs/orbit.json',
        merchantSlug: 'orbit',
        requestedDomain: 'other-merchant.example',
        requestedSwitchedAt: undefined,
        getR2Object: async () => r2Bytes,
        supabase: supabaseWithNewDomain,
      })
    ).rejects.toThrow('WFP_CUSTOM_DOMAIN_OWNERSHIP_MISMATCH');
  });
});
