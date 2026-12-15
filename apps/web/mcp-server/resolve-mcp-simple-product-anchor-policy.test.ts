import { describe, expect, it, vi } from 'vitest';
import { resolveMcpSimpleProductAnchorPolicy } from './resolve-mcp-simple-product-anchor-policy';

describe('resolveMcpSimpleProductAnchorPolicy', () => {
  it('skips RPC only when product has variants or already resolved policy', async () => {
    const rpc = vi.fn();
    const res = await resolveMcpSimpleProductAnchorPolicy({
      product: {
        id: 'p1',
        has_variants: true,
        inventory_tracking_policy: 'off',
      },
      supabase: { rpc },
      merchantId: 'm1',
    });

    expect(res.lookupFailed).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('still runs the anchor RPC when effective_policy and available_units are present as null', async () => {
    const rpc = vi.fn(async () => ({
      data: [
        {
          product_id: 'p-null-cols',
          effective_policy: 'serialized_strict',
          available_units: 2,
        },
      ],
      error: null,
    }));
    const res = await resolveMcpSimpleProductAnchorPolicy({
      product: {
        id: 'p-null-cols',
        has_variants: false,
        inventory_tracking_policy: 'serialized_strict',
        effective_policy: null,
        available_units: null,
      },
      supabase: { rpc: rpc as never },
      merchantId: 'm1',
    });

    expect(rpc).toHaveBeenCalledOnce();
    expect(res).toEqual({
      product: {
        id: 'p-null-cols',
        has_variants: false,
        inventory_tracking_policy: 'serialized_strict',
        effective_policy: 'serialized_strict',
        available_units: 2,
      },
      lookupFailed: false,
    });
  });

  it('resolves serialized_strict anchors even when parent stored policy is off, while preserving continue when no anchor exists', async () => {
    const strictFromOff = await resolveMcpSimpleProductAnchorPolicy({
      product: {
        id: 'p-off',
        has_variants: false,
        inventory_tracking_policy: 'off',
      },
      supabase: {
        rpc: vi.fn(async () => ({
          data: [
            {
              product_id: 'p-off',
              effective_policy: 'serialized_strict',
              available_units: 0,
            },
          ],
          error: null,
        })) as never,
      },
      merchantId: 'm1',
    });
    expect(strictFromOff).toEqual({
      product: {
        id: 'p-off',
        has_variants: false,
        inventory_tracking_policy: 'off',
        effective_policy: 'serialized_strict',
        available_units: 0,
      },
      lookupFailed: false,
    });

    const continueUnchanged = await resolveMcpSimpleProductAnchorPolicy({
      product: {
        id: 'p-cont',
        has_variants: false,
        inventory_tracking_policy: 'continue',
      },
      supabase: {
        rpc: vi.fn(async () => ({ data: [], error: null })) as never,
      },
      merchantId: 'm1',
    });
    expect(continueUnchanged).toEqual({
      product: {
        id: 'p-cont',
        has_variants: false,
        inventory_tracking_policy: 'continue',
      },
      lookupFailed: false,
    });
  });

  it('maps empty anchor results on serialized parents to effective_policy off only when active + published merchant provenance are verified', async () => {
    const emptyRpc = {
      rpc: vi.fn(async () => ({ data: [], error: null })) as never,
    };
    const verifiedOffRes = await resolveMcpSimpleProductAnchorPolicy({
      product: {
        id: 'p1',
        status: 'active',
        has_variants: false,
        inventory_tracking_policy: 'serialized_strict',
      },
      supabase: emptyRpc,
      merchantId: 'm1',
      verifiedPublishedMerchant: true,
    });
    expect(verifiedOffRes).toEqual({
      product: {
        id: 'p1',
        status: 'active',
        has_variants: false,
        inventory_tracking_policy: 'serialized_strict',
        effective_policy: 'off',
      },
      lookupFailed: false,
    });

    const unverifiedRes = await resolveMcpSimpleProductAnchorPolicy({
      product: {
        id: 'p1',
        has_variants: false,
        inventory_tracking_policy: 'serialized_strict',
      },
      supabase: emptyRpc,
      merchantId: 'm1',
    });
    expect(unverifiedRes).toEqual({
      product: {
        id: 'p1',
        has_variants: false,
        inventory_tracking_policy: 'serialized_strict',
      },
      lookupFailed: false,
    });
  });

  it('propagates lookupFailed on anchor RPC errors for both non-serialized and serialized parent policies because an off parent can carry a serialized_strict anchor', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failingSupabase = {
      rpc: vi.fn(async () => ({
        data: null,
        error: { message: 'rpc timeout' },
      })) as never,
    };

    try {
      const nonSerialized = await resolveMcpSimpleProductAnchorPolicy({
        product: {
          id: 'p-off',
          has_variants: false,
          inventory_tracking_policy: 'off',
        },
        supabase: failingSupabase,
        merchantId: 'm1',
      });
      expect(nonSerialized.lookupFailed).toBe(true);

      const serialized = await resolveMcpSimpleProductAnchorPolicy({
        product: {
          id: 'p-strict',
          has_variants: false,
          inventory_tracking_policy: 'serialized_strict',
        },
        supabase: failingSupabase,
        merchantId: 'm1',
      });
      expect(serialized.lookupFailed).toBe(true);
    } finally {
      error.mockRestore();
    }
  });
});
