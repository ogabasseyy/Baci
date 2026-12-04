import { fetchProductRow } from './product-utils';

const mockEq = jest.fn();
const mockMaybeSingle = jest.fn(async () => ({ data: null, error: null }));
const mockSelect = jest.fn();
const mockFrom = jest.fn();

jest.mock('@/lib/api', () => ({
  withSupabaseRetry: (operation: () => Promise<unknown>) => operation(),
}));

jest.mock('@/lib/supabase', () => ({
  supabase: { from: (...args: unknown[]) => mockFrom(...args) },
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
