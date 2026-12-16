import { cacheLife, cacheTag } from 'next/cache';
import { beforeEach, vi } from 'vitest';
import { brandAuthorityTaxonomy } from './brand-authority-taxonomy';
import {
  BRAND_AUTHORITY_PRODUCTS_SELECT,
  getCachedBrandAuthorityInventory as read,
} from './get-cached-brand-authority-inventory';

export const mockHydrate = vi.fn();
export const mockCreateClient = vi.fn();

vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock('@/lib/hydrate-public-products', () => ({
  hydrateAndSanitizePublicProducts: (...args: unknown[]) =>
    mockHydrate(...args),
}));
vi.mock('@/lib/storefront-category/brand-authority-public-data', () => ({
  brandAuthorityPublicData: {
    createClient: (...args: unknown[]) => mockCreateClient(...args),
  },
}));

export const EXPECTED_PRODUCTS_SELECT = BRAND_AUTHORITY_PRODUCTS_SELECT;
export const readUnboundedInventory = (
  ...args: Parameters<typeof read>
): ReturnType<typeof read> => read(...args);

const resolvedGoogle = brandAuthorityTaxonomy.getEntry('smartphones', 'google');
const resolvedXiaomi = brandAuthorityTaxonomy.getEntry('smartphones', 'xiaomi');
if (!resolvedGoogle || !resolvedXiaomi) {
  throw new Error('Expected Google and Xiaomi smartphone taxonomy entries');
}

export const googleEntry = resolvedGoogle;
export const xiaomiEntry = resolvedXiaomi;
export const getCacheLifeMock = () => vi.mocked(cacheLife);
export const getCacheTagMock = () => vi.mocked(cacheTag);

export function makeIndexedReadProduct(
  id: string,
  updatedAt: string,
  brand = 'Google'
) {
  return {
    id,
    name: `${brand} Phone ${id}`,
    slug: `${brand.toLowerCase()}-${id}`,
    description: `Description for ${id}`,
    images: [`https://cdn.example.com/${id}.jpg`],
    category: 'Smartphones',
    brand,
    price: 500_000,
    compare_at_price: null,
    condition: 'new',
    stock: 3,
    stock_quantity: 3,
    manage_stock: true,
    is_parent: true,
    parent_product_id: null,
    product_key_specs: { chipset: 'Tensor G4' },
    has_condition_offers: false,
    updated_at: updatedAt,
    categories: { id: 'cat-1', name: 'Smartphones', slug: 'smartphones' },
    product_categories: [
      { categories: { id: 'cat-1', name: 'Smartphones', slug: 'smartphones' } },
    ],
  };
}

export function createMockIndexedReadSupabase(options?: {
  rpcResult?:
    | { data: unknown; error: unknown }
    | (() => Promise<{ data: unknown; error: unknown }>);
  pkResults?: { data: unknown; error: unknown }[];
  rangeResults?: { data: unknown; error: unknown }[];
}) {
  const fromCalls: string[] = [];
  const selectCalls: string[] = [];
  const eqCalls: [string, unknown][] = [];
  const inCalls: [string, unknown[]][] = [];
  const ilikeCalls: [string, unknown][] = [];
  const orCalls: unknown[] = [];
  const rangeCalls: [number, number][] = [];
  const retryCalls: boolean[] = [];

  const pkQueue = [...(options?.pkResults ?? [])];
  const rangeQueue = [...(options?.rangeResults ?? [])];
  let currentMode: 'pk' | 'scan' = 'scan';

  const makeBuilder = () => {
    const resolveCurrent = () => {
      if (currentMode === 'pk') {
        return Promise.resolve(pkQueue.shift() ?? { data: [], error: null });
      }
      return Promise.resolve(rangeQueue.shift() ?? { data: [], error: null });
    };

    const builder: Record<string, unknown> = {
      select: vi.fn((cols: string) => {
        selectCalls.push(cols);
        return builder;
      }),
      eq: vi.fn((col: string, val: unknown) => {
        eqCalls.push([col, val]);
        return builder;
      }),
      in: vi.fn((col: string, vals: unknown[]) => {
        currentMode = 'pk';
        inCalls.push([col, vals]);
        return builder;
      }),
      or: vi.fn((expr: unknown) => {
        orCalls.push(expr);
        return builder;
      }),
      ilike: vi.fn((col: string, val: unknown) => {
        ilikeCalls.push([col, val]);
        return builder;
      }),
      order: vi.fn(() => builder),
      range: vi.fn((from: number, to: number) => {
        currentMode = 'scan';
        rangeCalls.push([from, to]);
        return builder;
      }),
      retry: vi.fn((enabled: boolean) => {
        retryCalls.push(enabled);
        return resolveCurrent();
      }),
    };
    return builder;
  };

  const rpcRetry = vi.fn(() => {
    if (typeof options?.rpcResult === 'function') {
      return options.rpcResult();
    }
    return Promise.resolve(
      options?.rpcResult ?? {
        data: { categoryAvailable: true, truncated: false, products: [] },
        error: null,
      }
    );
  });

  const rpc = vi.fn(() => ({
    retry: rpcRetry,
  }));

  const client = {
    from: vi.fn((table: string) => {
      fromCalls.push(table);
      if (table === 'categories') {
        throw new Error('Unexpected categories fallback query');
      }
      currentMode = 'scan';
      return makeBuilder();
    }),
    rpc,
  };

  return {
    client,
    rpc,
    rpcRetry,
    fromCalls,
    selectCalls,
    eqCalls,
    inCalls,
    ilikeCalls,
    orCalls,
    rangeCalls,
    retryCalls,
  };
}

export function setupIndexedReadTest() {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHydrate.mockImplementation(
      async (_supabase, _merchantId, products) => products
    );
  });
}
