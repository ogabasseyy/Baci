import { cacheLife, cacheTag } from 'next/cache';
import { afterEach, beforeEach, vi } from 'vitest';
import { brandAuthorityTaxonomy } from './brand-authority-taxonomy';
import { getCachedBrandAuthorityInventory as read } from './get-cached-brand-authority-inventory';

export const hydrate = vi.fn();
export const counts = vi.fn();
export const readPool = vi.fn();
export const readRpc = vi.fn();
export const poolResponse = (products: unknown[]) => ({
  data: { store: { pool: products } },
  error: null,
});
export const rpcPoolResponse = (
  products: unknown[],
  categoryAvailable = true,
  truncated = false
) => ({
  data: { categoryAvailable, truncated, products },
  error: null,
});
let signal: AbortSignal | undefined;
export const query = {
  select: vi.fn(),
  eq: vi.fn(),
  or: vi.fn(),
  ilike: vi.fn(),
  order: vi.fn(),
  range: vi.fn(),
  maybeSingle: vi.fn(),
};
export const rpcMock = vi.fn();

vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock('@/lib/hydrate-public-products', () => ({
  hydrateAndSanitizePublicProducts: (...args: unknown[]) => hydrate(...args),
}));
vi.mock(
  import('@/lib/public-serialized-availability-counts'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    fetchPublicSerializedAvailabilityCounts: (...args: unknown[]) =>
      counts(...args),
  })
);
vi.mock('./brand-authority-public-data', () => ({
  brandAuthorityPublicData: {
    createClient: (s?: AbortSignal) => {
      signal = s;
      return { from: () => query, rpc: rpcMock };
    },
  },
}));
const entry = brandAuthorityTaxonomy.getEntry('smartphones', 'apple');
if (!entry) throw new Error('Missing Apple entry');

export const getCacheLifeMock = () => cacheLife;
export const getCacheTagMock = () => cacheTag;
export const readInventory = (merchantId = 'merchant-1', maxProducts = 300) =>
  read(merchantId, 'smartphones', entry, { maxProducts });
export const getSignal = () => signal;
export const load = () => readInventory('merchant-1', 300);
export const rows = [
  {
    id: 'p-1',
    name: 'iPhone 15',
    brand: 'Apple',
    price: 100,
    stock: 3,
    manage_stock: true,
    category: 'Smartphones',
  },
];
export function setupBrandInventoryTest() {
  beforeEach(() => {
    vi.resetAllMocks();
    signal = undefined;
    for (const method of [
      'select',
      'eq',
      'or',
      'ilike',
      'order',
      'range',
    ] as const)
      query[method].mockReturnValue(query);
    query.maybeSingle.mockReturnValue({
      overrideTypes: () => ({ stripNulls: () => ({ retry: readPool }) }),
    });
    rpcMock.mockImplementation((fnName: string) => {
      if (fnName === 'get_storefront_brand_authority_pool_v1') {
        return { retry: readRpc };
      }
      return { overrideTypes: () => ({ retry: counts }) };
    });
    readRpc.mockResolvedValue(rpcPoolResponse(rows));
    readPool.mockResolvedValue(poolResponse(rows));
    counts.mockResolvedValue([]);
    hydrate.mockImplementation(
      async (_client, _merchantId, products) => products
    );
  });
  afterEach(() => vi.useRealTimers());
}
