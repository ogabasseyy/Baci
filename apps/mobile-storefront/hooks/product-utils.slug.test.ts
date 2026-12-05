import { fetchProductRow, resolveProductRow } from './product-utils';
import { validProductRow } from './product-utils.test-fixture';

const mockEq = jest.fn();
const mockMaybeSingle = jest.fn(async () => ({ data: null, error: null }));
const mockSelect = jest.fn();
const mockFrom = jest.fn();

jest.mock('@/lib/api', () => ({
  withSupabaseRetry: (operation: () => Promise<unknown>) => operation(),
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
    rpc: async () => ({ data: null, error: null }),
  },
}));

it('passes the catalog slug with its original case and punctuation to the scoped product lookup', async () => {
  const chain = {
    eq: mockEq,
    select: mockSelect,
    maybeSingle: mockMaybeSingle,
  };
  mockEq.mockReturnValue(chain);
  mockSelect.mockReturnValue(chain);
  mockFrom.mockReturnValue(chain);

  await fetchProductRow('test-merchant', 'iPhone-13.Pro', 'Chat card lookup');

  expect(mockFrom).toHaveBeenCalledWith('products');
  expect(mockEq.mock.calls).toEqual([
    ['merchant_id', 'test-merchant'],
    ['status', 'active'],
    ['slug', 'iPhone-13.Pro'],
  ]);
});

it('finds a lowercased dotted listing after an exact mixed-case route misses', async () => {
  const listing = { ...validProductRow, slug: 'iphone-11.midnight' };
  const exactEq = jest.fn();
  const fallbackEq = jest.fn();
  const exact = {
    eq: exactEq,
    select: jest.fn(),
    maybeSingle: mockMaybeSingle,
  };
  const fallback = {
    eq: fallbackEq,
    select: jest.fn(),
    maybeSingle: jest.fn(async () => ({ data: listing, error: null })),
  };
  exact.eq.mockReturnValue(exact);
  exact.select.mockReturnValue(exact);
  fallback.eq.mockReturnValue(fallback);
  fallback.select.mockReturnValue(fallback);
  mockFrom.mockReturnValueOnce(exact).mockReturnValueOnce(fallback);

  await expect(
    resolveProductRow('test-merchant', 'iPhone-11.midnight')
  ).resolves.toMatchObject({
    slug: listing.slug,
  });
  expect(exactEq).toHaveBeenCalledWith('slug', 'iPhone-11.midnight');
  expect(fallbackEq).toHaveBeenCalledWith('merchant_id', 'test-merchant');
  expect(fallbackEq).toHaveBeenCalledWith('slug', listing.slug);
});
