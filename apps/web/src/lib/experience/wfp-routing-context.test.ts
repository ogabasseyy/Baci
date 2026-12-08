// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { resolveAndVerifyBrokerRoutingContext } from './wfp-routing-context';

const MERCHANT_A = '11111111-1111-4111-8111-111111111111';
const MERCHANT_B = '99999999-9999-4999-8999-999999999999';

function makeMockSupabase(
  ownedId: string,
  ownedSlug: string,
  rpcDomain: string
) {
  return {
    from: (table: string) => {
      if (table !== 'merchants') throw new Error(`Unexpected table ${table}`);
      const q = {
        select: () => q,
        eq: (_col: string, id: string) => ({
          maybeSingle: async () => ({
            data: id === ownedId ? { id: ownedId, slug: ownedSlug } : null,
            error: null,
          }),
        }),
      };
      return q;
    },
    rpc: async () => ({
      data: [
        {
          custom_domain: rpcDomain,
          edge_enabled: true,
          edge_switched_at: '2026-12-10T00:00:00Z',
        },
      ],
      error: null,
    }),
  } as never as SupabaseClient;
}

describe('resolveAndVerifyBrokerRoutingContext', () => {
  it('enforces merchantId <-> merchantSlug ownership, retains previousR2Domain, and rejects unowned custom domains', async () => {
    const r2Bytes = new TextEncoder().encode(
      JSON.stringify({
        merchantId: MERCHANT_A,
        customDomain: 'old-orbit.example',
        edgeSwitchedAt: '2026-12-06T00:00:00Z',
      })
    );
    const supabaseWithNewDomain = makeMockSupabase(
      MERCHANT_A,
      'orbit',
      'new-orbit.example'
    );

    const resolved = await resolveAndVerifyBrokerRoutingContext({
      slugKey: 'routing/slugs/orbit.json',
      merchantId: MERCHANT_A,
      merchantSlug: 'orbit',
      requestedDomain: undefined,
      requestedSwitchedAt: undefined,
      getR2Object: async () => r2Bytes,
      supabase: supabaseWithNewDomain,
    });
    expect(resolved).toEqual({
      effectiveDomain: 'new-orbit.example',
      effectiveDomains: ['new-orbit.example'],
      previousR2Domain: 'old-orbit.example',
      previousR2Domains: ['old-orbit.example'],
      pendingSupersededDomains: [],
      effectiveSwitchedAt: '2026-12-10T00:00:00.000Z',
      wasEdgeEnabled: true,
    });

    // Pairing Merchant A's ID with Merchant B's slug fails closed before any RPC/R2 mutation
    await expect(
      resolveAndVerifyBrokerRoutingContext({
        slugKey: 'routing/slugs/other-slug.json',
        merchantId: MERCHANT_A,
        merchantSlug: 'other-slug',
        requestedDomain: undefined,
        requestedSwitchedAt: undefined,
        getR2Object: async () => null,
        supabase: supabaseWithNewDomain,
      })
    ).rejects.toThrow('WFP_MERCHANT_SLUG_OWNERSHIP_MISMATCH');

    // Existing R2 descriptor belonging to Merchant B also fails closed
    await expect(
      resolveAndVerifyBrokerRoutingContext({
        slugKey: 'routing/slugs/orbit.json',
        merchantId: MERCHANT_B,
        merchantSlug: 'orbit',
        requestedDomain: undefined,
        requestedSwitchedAt: undefined,
        getR2Object: async () => r2Bytes,
        supabase: makeMockSupabase(MERCHANT_B, 'orbit', 'new-orbit.example'),
      })
    ).rejects.toThrow('WFP_MERCHANT_SLUG_OWNERSHIP_MISMATCH');

    await expect(
      resolveAndVerifyBrokerRoutingContext({
        slugKey: 'routing/slugs/orbit.json',
        merchantId: MERCHANT_A,
        merchantSlug: 'orbit',
        requestedDomain: 'other-merchant.example',
        requestedSwitchedAt: undefined,
        getR2Object: async () => r2Bytes,
        supabase: supabaseWithNewDomain,
      })
    ).rejects.toThrow('WFP_CUSTOM_DOMAIN_OWNERSHIP_MISMATCH');

    // Explicit customDomain: null override also fails closed when authoritative RPC still reports an active domain
    await expect(
      resolveAndVerifyBrokerRoutingContext({
        slugKey: 'routing/slugs/orbit.json',
        merchantId: MERCHANT_A,
        merchantSlug: 'orbit',
        requestedDomain: null,
        requestedSwitchedAt: undefined,
        getR2Object: async () => r2Bytes,
        supabase: supabaseWithNewDomain,
      })
    ).rejects.toThrow('WFP_CUSTOM_DOMAIN_OWNERSHIP_MISMATCH');
  });

  it('preserves primary and secondary active custom domains from active_domains RPC array', async () => {
    const multiDomainSupabase = {
      from: () => {
        const q = {
          select: () => q,
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: MERCHANT_A, slug: 'orbit' },
              error: null,
            }),
          }),
        };
        return q;
      },
      rpc: async () => ({
        data: [
          {
            custom_domain: 'orbit.example',
            active_domains: ['orbit.example', 'shop.orbit.example'],
            edge_enabled: true,
            edge_switched_at: '2026-12-10T00:00:00Z',
          },
        ],
        error: null,
      }),
    } as never as SupabaseClient;

    const multi = await resolveAndVerifyBrokerRoutingContext({
      slugKey: 'routing/slugs/orbit.json',
      merchantId: MERCHANT_A,
      merchantSlug: 'orbit',
      requestedDomain: undefined,
      requestedSwitchedAt: undefined,
      getR2Object: async () => null,
      supabase: multiDomainSupabase,
    });
    expect(multi.effectiveDomain).toBe('orbit.example');
    expect(multi.effectiveDomains).toEqual([
      'orbit.example',
      'shop.orbit.example',
    ]);

    // When supabase.rpc is unavailable and R2 holds activeDomains, fails closed rather than dropping active domains
    const noRpcSupabase = {
      from: multiDomainSupabase.from,
    } as never as SupabaseClient;
    await expect(
      resolveAndVerifyBrokerRoutingContext({
        slugKey: 'routing/slugs/orbit.json',
        merchantId: MERCHANT_A,
        merchantSlug: 'orbit',
        requestedDomain: undefined,
        requestedSwitchedAt: undefined,
        getR2Object: async () =>
          new TextEncoder().encode(
            JSON.stringify({
              merchantId: MERCHANT_A,
              customDomain: null,
              activeDomains: ['shop.orbit.example'],
            })
          ),
        supabase: noRpcSupabase,
      })
    ).rejects.toThrow('WFP_CUSTOM_DOMAIN_OWNERSHIP_MISMATCH');

    // Explicit actorUserId vs merchants.user_id check blocks non-owner even if caller bypassed RLS
    const bypassedRlsSupabase = {
      auth: {
        getUser: async () => ({
          data: { user: { id: MERCHANT_B } },
          error: null,
        }),
      },
      from: () => {
        const q = {
          select: () => q,
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: MERCHANT_A, slug: 'orbit', user_id: MERCHANT_A },
              error: null,
            }),
          }),
        };
        return q;
      },
      rpc: multiDomainSupabase.rpc,
    } as never as SupabaseClient;
    await expect(
      resolveAndVerifyBrokerRoutingContext({
        slugKey: 'routing/slugs/orbit.json',
        actorUserId: MERCHANT_B,
        merchantId: MERCHANT_A,
        merchantSlug: 'orbit',
        requestedDomain: undefined,
        requestedSwitchedAt: undefined,
        getR2Object: async () => null,
        supabase: bypassedRlsSupabase,
      })
    ).rejects.toThrow('WFP_MERCHANT_SLUG_OWNERSHIP_MISMATCH');

    // Missing or null merchants.user_id also fails closed when actorUserId verification is active
    const nullOwnerSupabase = {
      from: () => {
        const q = {
          select: () => q,
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: MERCHANT_A, slug: 'orbit', user_id: null },
              error: null,
            }),
          }),
        };
        return q;
      },
      rpc: multiDomainSupabase.rpc,
    } as never as SupabaseClient;
    await expect(
      resolveAndVerifyBrokerRoutingContext({
        slugKey: 'routing/slugs/orbit.json',
        actorUserId: MERCHANT_A,
        merchantId: MERCHANT_A,
        merchantSlug: 'orbit',
        requestedDomain: undefined,
        requestedSwitchedAt: undefined,
        getR2Object: async () => null,
        supabase: nullOwnerSupabase,
      })
    ).rejects.toThrow('WFP_MERCHANT_SLUG_OWNERSHIP_MISMATCH');

    // Unpublished store (0 rows from resolve_storefront_edge_routing) resolves active custom domains from RLS-scoped public.domains
    const unpublishedStoreSupabase = {
      from: (table: string) => {
        if (table === 'merchants') {
          const q = {
            select: () => q,
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: MERCHANT_A, slug: 'orbit', user_id: MERCHANT_A },
                error: null,
              }),
            }),
          };
          return q;
        }
        if (table === 'domains') {
          return {
            select: () => ({
              eq: async () => ({
                data: [
                  {
                    domain: 'secondary.orbit.example',
                    status: 'active',
                    domain_type: 'purchased',
                    is_primary: false,
                    edge_switched_at: null,
                  },
                  {
                    domain: 'orbit.example',
                    status: 'active',
                    domain_type: 'custom',
                    is_primary: true,
                    edge_switched_at: '2026-12-10T00:00:00Z',
                  },
                  {
                    domain: 'pending.orbit.example',
                    status: 'pending',
                    domain_type: 'custom',
                    is_primary: false,
                    edge_switched_at: null,
                  },
                ],
                error: null,
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
      rpc: async () => ({ data: [], error: null }),
    } as never as SupabaseClient;

    const prePublishCtx = await resolveAndVerifyBrokerRoutingContext({
      slugKey: 'routing/slugs/orbit.json',
      actorUserId: MERCHANT_A,
      merchantId: MERCHANT_A,
      merchantSlug: 'orbit',
      requestedDomain: undefined,
      requestedSwitchedAt: undefined,
      getR2Object: async () => null,
      supabase: unpublishedStoreSupabase,
    });
    expect(prePublishCtx.effectiveDomain).toBe('orbit.example');
    expect(prePublishCtx.effectiveDomains).toEqual([
      'orbit.example',
      'secondary.orbit.example',
    ]);
  });
});
