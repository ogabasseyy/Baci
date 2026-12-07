import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BRAND_AUTHORITY_CACHE_TIMEOUT_MS } from '@/lib/storefront-category/get-cached-brand-authority-inventory';
import { articleBrandAuthorityReadCooldown } from '@/lib/storefront-category/load-brand-authority-inventory-safely';
import { verifyEligibleHubsAgainstDestination as verify } from './verify-eligible-hubs-against-destination';

const readPool = vi.fn();
const legacyCategory = vi.fn();
const readRpcPool = vi.fn();
const readCounts = vi.fn();
const rpc = vi.fn();
let signal: AbortSignal | undefined;
const query = {
  select: vi.fn(),
  eq: vi.fn(),
  or: vi.fn(),
  ilike: vi.fn(),
  order: vi.fn(),
  range: vi.fn(),
  maybeSingle: vi.fn(),
};
vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock('@/lib/storefront-category/brand-authority-public-data', () => ({
  brandAuthorityPublicData: {
    getCategory: (...args: unknown[]) => legacyCategory(...args),
    createClient: (s?: AbortSignal) => {
      signal = s;
      return { from: () => query, rpc };
    },
  },
}));
const products = Array.from({ length: 5 }, (_, i) => ({
  id: `p-${i}`,
  name: `iPhone 15 ${i}`,
  slug: `p-${i}`,
  brand: 'Apple',
  price: 100,
  stock: 2,
  manage_stock: true,
  category: 'Smartphones',
  has_variants: false,
  inventory_tracking_policy: 'serialized_strict',
}));
const args = {
  merchantId: 'merchant-1',
  categorySlug: 'smartphones',
  hubs: {
    brandHubs: [
      { href: '/smartphones/brands/apple', label: 'Apple', brand_key: 'apple' },
    ],
    familyHubs: [
      {
        href: '/smartphones/brands/apple/families/iphone-15',
        label: 'iPhone 15',
        brand_key: 'apple',
        family_key: 'iphone-15',
      },
    ],
  },
};
const empty = { brandHubs: [], familyHubs: [] };
const poolResponse = (pool: typeof products) => ({
  data: { store: { pool } },
  error: null,
});
describe('article verification cancellation through the shared inventory reader', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    articleBrandAuthorityReadCooldown.reset();
    signal = undefined;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const name of [
      'select',
      'eq',
      'or',
      'ilike',
      'order',
      'range',
    ] as const)
      query[name].mockReturnValue(query);
    legacyCategory.mockResolvedValue({ id: 'c-1', name: 'Smartphones' });
    query.maybeSingle.mockReturnValue({
      overrideTypes: () => ({ stripNulls: () => ({ retry: readPool }) }),
    });
    readPool.mockResolvedValue(poolResponse(products));
    readRpcPool.mockResolvedValue({
      data: {
        categoryAvailable: true,
        truncated: false,
        products: products.map((product) => ({
          ...product,
          serialized_stock_hydrated: true,
        })),
      },
      error: null,
    });
    readCounts.mockResolvedValue({
      data: products.map(({ id }) => ({
        product_id: id,
        variant_id: null,
        public_available_units: 2,
      })),
      error: null,
    });
    rpc.mockImplementation((fnName: string) => {
      if (fnName === 'get_storefront_brand_authority_pool_v1') {
        return { retry: readRpcPool };
      }
      return { overrideTypes: readCounts };
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('verifies brand and family using one bounded RPC operation without extra stock calls', async () => {
    const result = await verify(args);
    expect(result.brandHubs).toHaveLength(1);
    expect(result.familyHubs).toHaveLength(1);
    expect(result.brandHubs[0].product_count).toBe(5);
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'get_storefront_brand_authority_pool_v1',
      {
        p_merchant_id: args.merchantId,
        p_category_slug: args.categorySlug,
        p_brands: ['Apple', 'iPhone'],
        p_max_products: 300,
      }
    );
    expect(legacyCategory).not.toHaveBeenCalled();
  });

  it('verifies brand and family via fallback when RPC returns PGRST202', async () => {
    readRpcPool.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'missing function' },
    });
    const result = await verify(args);
    expect(result.brandHubs).toHaveLength(1);
    expect(result.familyHubs).toHaveLength(1);
    expect(result.brandHubs[0].product_count).toBe(5);
    expect(query.range).toHaveBeenCalledExactlyOnceWith(0, 300, {
      referencedTable: 'store.pool',
    });
    expect(readPool).toHaveBeenCalledExactlyOnceWith(false);
    expect(legacyCategory).not.toHaveBeenCalled();
  });

  it('returns empty at the outer 3s budget and aborts a stalled pool at the inner cache deadline', async () => {
    vi.useFakeTimers();
    readRpcPool.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'missing function' },
    });
    let resolveRows: (value: unknown) => void = () => {};
    readPool.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRows = resolve;
        })
    );
    const result = verify(args);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await result).toEqual(empty);
    await vi.advanceTimersByTimeAsync(BRAND_AUTHORITY_CACHE_TIMEOUT_MS - 3000);
    expect(signal?.aborted).toBe(true);
    resolveRows(poolResponse(products));
    await vi.advanceTimersByTimeAsync(1);
    expect(readCounts).not.toHaveBeenCalled();
  });

  it('aborts a stalled serialized fallback count request with the inner cache deadline', async () => {
    vi.useFakeTimers();
    readRpcPool.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'missing function' },
    });
    readCounts.mockImplementationOnce(() => new Promise(() => {}));
    const result = verify(args);
    await vi.advanceTimersByTimeAsync(0);
    expect(rpc).toHaveBeenCalledWith(
      'get_public_serialized_variant_availability_counts',
      {
        p_merchant_id: args.merchantId,
        p_product_ids: products.map(({ id }) => id),
        p_branch_id: null,
      }
    );
    await vi.advanceTimersByTimeAsync(3000);
    expect(await result).toEqual(empty);
    await vi.advanceTimersByTimeAsync(BRAND_AUTHORITY_CACHE_TIMEOUT_MS - 3000);
    expect(signal?.aborted).toBe(true);
  });

  it('omits both brand and family when the active category is missing', async () => {
    readRpcPool.mockResolvedValueOnce({
      data: { categoryAvailable: false, truncated: false, products: [] },
      error: null,
    });
    expect(await verify(args)).toEqual(empty);
    expect(readCounts).not.toHaveBeenCalled();
  });

  it('does not verify or hydrate a partial oversized pool', async () => {
    readRpcPool.mockResolvedValueOnce({
      data: {
        categoryAvailable: true,
        truncated: true,
        products: Array.from({ length: 301 }, (_, i) => ({
          ...products[0],
          id: `p-${i}`,
        })),
      },
      error: null,
    });
    expect(await verify(args)).toEqual(empty);
    expect(readCounts).not.toHaveBeenCalled();
  });

  it('omits links on query errors rather than trusting preview counts', async () => {
    readRpcPool.mockResolvedValueOnce({
      data: null,
      error: new Error('unavailable'),
    });
    expect(await verify(args)).toEqual(empty);
  });
});
