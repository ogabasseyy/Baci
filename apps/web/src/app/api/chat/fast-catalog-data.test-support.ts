import { beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    in: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
  };
  return { query, from: vi.fn(), rpc: vi.fn(), ranked: vi.fn() };
});

vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));
vi.mock('@/lib/storefront-search', () => ({
  searchStorefrontProducts: mocks.ranked,
}));

import { loadFastCatalogProducts as loadFastCatalogProductsImpl } from './fast-catalog-data';
export const loadFastCatalogProducts = loadFastCatalogProductsImpl;

const intent = {
  categoryId: 'phones',
  kind: 'search' as const,
  query: 'iPhone 16',
  wifiOnly: false,
  isPhoneCategory: true,
};
const row = {
  id: 'p1',
  merchant_id: 'merchant-1',
  category_id: 'phones',
  name: 'iPhone 16',
  slug: 'iphone-16',
  price: 200_000,
  description: null,
  brand: 'Apple',
  category: 'Smartphones',
  images: [],
  stock: 1,
  stock_quantity: 1,
  manage_stock: true,
  has_variants: false,
  has_condition_offers: false,
  variant_model: 'legacy',
  available_conditions: ['new'],
  condition: 'new',
  status: 'active',
};
beforeEach(() => {
  vi.clearAllMocks();
  for (const name of ['select', 'eq', 'in', 'order'] as const)
    mocks.query[name].mockReturnValue(mocks.query);
  mocks.query.limit.mockResolvedValue({ data: [row], error: null });
  mocks.from.mockReturnValue(mocks.query);
  mocks.ranked.mockResolvedValue({
    productIds: ['p1'],
    count: 1,
    didYouMean: null,
    query: 'iPhone 16',
  });
  mocks.rpc.mockResolvedValue({ data: [], count: 0, error: null });
});

export { intent, mocks, row };
