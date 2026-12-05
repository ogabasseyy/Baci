import { cacheLife } from 'next/cache';
import { afterEach, beforeEach, vi } from 'vitest';
import { brandAuthorityTaxonomy } from './brand-authority-taxonomy';
import { getCachedBrandAuthorityCategory } from './get-cached-brand-authority-category';
import { getCachedBrandAuthorityInventory as read } from './get-cached-brand-authority-inventory';

export const hydrate = vi.fn();
export const counts = vi.fn();
export const category = vi.fn();
let signal: AbortSignal | undefined;
export const query = {
  select: vi.fn(),
  eq: vi.fn(),
  or: vi.fn(),
  ilike: vi.fn(),
  order: vi.fn(),
  range: vi.fn(),
  stripNulls: vi.fn(),
  not: vi.fn(),
  maybeSingle: vi.fn(),
};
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
    readCategory: (...args: unknown[]) => {
      signal = args[2] as AbortSignal;
      return category(...args);
    },
    createClient: (s?: AbortSignal) => {
      signal = s;
      return { from: () => query };
    },
  },
}));
const entry = brandAuthorityTaxonomy.getEntry('smartphones', 'apple');
if (!entry) throw new Error('Missing Apple entry');

export const getCacheLifeMock = () => cacheLife;
export const readCategoryWithCache = (
  ...args: Parameters<typeof getCachedBrandAuthorityCategory>
) => getCachedBrandAuthorityCategory(...args);
export const readInventory = (timeoutMs: number, joinCategory = false) =>
  read('merchant-1', 'smartphones', entry, {
    maxProducts: 300,
    timeoutMs,
    joinCategory,
  });
export const getSignal = () => signal;
export const load = () => readInventory(1000);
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
      'not',
      'stripNulls',
    ] as const)
      query[method].mockReturnValue(query);
    category.mockResolvedValue({ id: 'c-1', name: 'Smartphones' });
    query.range.mockResolvedValue({ data: rows, count: 1, error: null });
    counts.mockResolvedValue([]);
    hydrate.mockImplementation(
      async (_client, _merchantId, products) => products
    );
  });
  afterEach(() => vi.useRealTimers());
}
