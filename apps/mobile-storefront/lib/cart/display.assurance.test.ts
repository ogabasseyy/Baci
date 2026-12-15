import { isNativeLineAssuranceEligible } from '../../stores/cart-assurance-default';
import { hydrateNativeCart } from './display';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

it('preserves category metadata during hydration so negotiated laptops keep assurance eligibility', async () => {
  const laptopLine = {
    product_id: '33333333-3333-4333-8333-333333333333',
    slug: 'dell-inspiron-15',
    name: 'Dell Inspiron 15',
    price: 120_000,
    quantity: 1,
    category: 'Laptops',
    category_slug: 'laptops',
  };
  const snapshot = {
    merchantId: 'merchant-a',
    cartId: 'cart',
    version: 1,
    state: 'active' as const,
    currency: 'NGN',
    subtotalMinor: 9_000_000,
    totalMinor: 9_000_000,
    estimatedTotals: false,
    expiresAt: '2099-01-01T00:00:00Z',
    lines: [
      {
        id: 'laptop-line',
        item: { productId: laptopLine.product_id },
        quantity: 1,
        unitPriceMinor: 9_000_000,
        lineTotalMinor: 9_000_000,
        hasAssurance: true,
      },
    ],
  };

  const hydrated = await hydrateNativeCart(snapshot, [], () =>
    Promise.resolve({
      id: laptopLine.product_id,
      slug: laptopLine.slug,
      name: laptopLine.name,
      category: 'Laptops',
      category_slug: 'laptops',
    })
  );
  expect(hydrated.items[0]).toMatchObject({
    category: 'Laptops',
    category_slug: 'laptops',
  });
  expect(isNativeLineAssuranceEligible(hydrated.items[0], 90_000)).toBe(true);

  const fallback = await hydrateNativeCart(
    snapshot,
    [{ ...laptopLine, id: 'cached-line' }],
    () => Promise.resolve(null)
  );
  expect(fallback.items[0]).toMatchObject({
    category: 'Laptops',
    category_slug: 'laptops',
  });
  expect(isNativeLineAssuranceEligible(fallback.items[0], 90_000)).toBe(true);
});
