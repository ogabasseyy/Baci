import { describe, expect, it, vi } from 'vitest';
import { resolveMcpSimpleProductAnchorPolicy } from './resolve-mcp-simple-product-anchor-policy';

describe('resolveMcpSimpleProductAnchorPolicy', () => {
  it('skips RPC for variant products or non-serialized policies', async () => {
    const rpc = vi.fn();
    const res = await resolveMcpSimpleProductAnchorPolicy({
      product: {
        id: 'p1',
        has_variants: false,
        inventory_tracking_policy: 'continue',
      },
      supabase: { rpc },
      merchantId: 'm1',
    });

    expect(res.lookupFailed).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('maps empty anchor results to effective_policy off and preserves strict/unlimited projections', async () => {
    const offRes = await resolveMcpSimpleProductAnchorPolicy({
      product: {
        id: 'p1',
        has_variants: false,
        inventory_tracking_policy: 'serialized_strict',
      },
      supabase: { rpc: vi.fn(async () => ({ data: [], error: null })) as never },
      merchantId: 'm1',
    });
    expect(offRes).toEqual({
      product: {
        id: 'p1',
        has_variants: false,
        inventory_tracking_policy: 'serialized_strict',
        effective_policy: 'off',
      },
      lookupFailed: false,
    });

    const strictRes = await resolveMcpSimpleProductAnchorPolicy({
      product: {
        id: 'p1',
        has_variants: false,
        inventory_tracking_policy: 'serialized_strict',
      },
      supabase: {
        rpc: vi.fn(async () => ({
          data: [
            {
              product_id: 'p1',
              effective_policy: 'serialized_strict',
              available_units: 3,
            },
          ],
          error: null,
        })) as never,
      },
      merchantId: 'm1',
    });
    expect(strictRes).toEqual({
      product: {
        id: 'p1',
        has_variants: false,
        inventory_tracking_policy: 'serialized_strict',
        effective_policy: 'serialized_strict',
        available_units: 3,
      },
      lookupFailed: false,
    });
  });
});
