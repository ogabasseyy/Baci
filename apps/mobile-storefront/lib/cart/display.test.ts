import {
  getCartCatalogSubtotalWithAssurance,
  getCartItemEffectivePrice,
} from '../cart-pricing';
import { hydrateNativeCart, nativeCartInput } from './display';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
const item = {
  product_id: '11111111-1111-4111-8111-111111111111',
  slug: 'phone',
  name: 'Phone',
  price: 999,
  quantity: 3,
  condition: 'New',
  variant_attributes: { engraving: 'Keep CASE' },
  color: 'Blue',
  storage: '128GB',
};
it('preserves all option keys, condition and voucher identity without trusting cached prices', () => {
  // A partial voucher pair is an ordinary line and keeps quantity.
  expect(nativeCartInput({ ...item, voucher_award_id: 'award' })).toMatchObject(
    {
      quantity: 3,
      voucherAwardId: 'award',
    }
  );
  expect(
    nativeCartInput({
      ...item,
      voucher_token: 'tok',
      voucher_award_id: 'award',
    })
  ).toMatchObject({ quantity: 1, voucherToken: 'tok' });
  expect(() => nativeCartInput({ ...item, condition: 'mystery' })).toThrow();
});
it('renders server prices and blocks checkout metadata readiness on missing product hydration', async () => {
  const load = jest.fn().mockResolvedValue(null);
  const snapshot = {
    merchantId: 'merchant-a',
    cartId: 'cart',
    version: 1,
    state: 'active' as const,
    currency: 'NGN',
    subtotalMinor: 1200,
    totalMinor: 1200,
    estimatedTotals: false,
    expiresAt: '2099-01-01T00:00:00Z',
    lines: [
      {
        id: 'server-line',
        item: nativeCartInput(item).item,
        quantity: 2,
        unitPriceMinor: 600,
        lineTotalMinor: 1200,
      },
    ],
  };
  const result = await hydrateNativeCart(
    snapshot,
    [{ ...item, id: 'old-line' }],
    load
  );
  expect(result.metadataReady).toBe(false);
  expect(result.items[0]).toMatchObject({
    id: 'server-line',
    price: 6,
    quantity: 2,
    name: 'Phone',
  });
  expect(load).toHaveBeenCalledWith('merchant-a', item.product_id);
});

it.each([
  { kind: 'ordinary', effectivePrice: 100_000, terms: {} },
  {
    kind: 'accepted Santa',
    effectivePrice: 98_000,
    terms: {
      negotiatedUnitPriceMinor: 9_800_000,
      negotiationStatus: 'accepted' as const,
    },
  },
  {
    kind: 'voucher',
    effectivePrice: 0,
    terms: { voucherToken: 'voucher-token', voucherAwardId: 'voucher-award' },
  },
])('uses the live catalog subtotal when shipping $kind lines', async ({
  effectivePrice,
  terms,
}) => {
  const unitPriceMinor = effectivePrice * 100;
  const { items } = await hydrateNativeCart(
    {
      merchantId: 'merchant-a',
      cartId: 'cart',
      version: 1,
      state: 'active',
      currency: 'NGN',
      subtotalMinor: unitPriceMinor,
      totalMinor: unitPriceMinor,
      estimatedTotals: false,
      expiresAt: '2099-01-01T00:00:00Z',
      lines: [
        {
          id: 'server-line',
          item: nativeCartInput(item).item,
          quantity: 1,
          unitPriceMinor,
          catalogUnitPriceMinor: 10_000_000,
          lineTotalMinor: unitPriceMinor,
          ...terms,
        },
      ],
    },
    [{ ...item, id: 'old-line', catalog_price: 120_000 }],
    async () => ({ id: item.product_id, slug: item.slug, name: item.name })
  );
  expect(getCartItemEffectivePrice(items[0])).toBe(effectivePrice);
  expect(getCartCatalogSubtotalWithAssurance(items)).toBe(100_000);
  expect(items[0]?.catalog_price).toBe(100_000);
});

it('never renders a mismatched product projection returned by hydration', async () => {
  const snapshot = {
    merchantId: 'merchant-a',
    cartId: 'cart',
    version: 1,
    state: 'active' as const,
    currency: 'NGN',
    subtotalMinor: 600,
    totalMinor: 600,
    estimatedTotals: false,
    expiresAt: '2099-01-01T00:00:00Z',
    lines: [
      {
        id: 'line',
        item: nativeCartInput(item).item,
        quantity: 1,
        unitPriceMinor: 600,
        lineTotalMinor: 600,
      },
    ],
  };
  const result = await hydrateNativeCart(snapshot, [], async () => ({
    id: 'different-product',
    name: 'Foreign item',
    slug: 'foreign',
  }));
  expect(result.items[0].name).toBe('Item unavailable');
  expect(result.items[0].slug).toBe(item.product_id);
});

it('preserves explicit assurance choices when importing native items', () => {
  expect(nativeCartInput({ ...item, hasAssurance: true }).hasAssurance).toBe(
    true
  );
  expect(nativeCartInput({ ...item, hasAssurance: false }).hasAssurance).toBe(
    false
  );
});

it('hydrates isSantaOffer and max_quantity 1 from canonical server lines without local pins', async () => {
  const { items } = await hydrateNativeCart(
    {
      merchantId: 'merchant-a',
      cartId: 'cart',
      version: 1,
      state: 'active',
      currency: 'NGN',
      subtotalMinor: 9800,
      totalMinor: 9800,
      estimatedTotals: false,
      expiresAt: '2099-01-01T00:00:00Z',
      lines: [
        {
          id: 'santa-server-line',
          item: nativeCartInput(item).item,
          quantity: 1,
          unitPriceMinor: 9800,
          catalogUnitPriceMinor: 10000,
          lineTotalMinor: 9800,
          isSantaOffer: true,
        },
      ],
    },
    [],
    async () => ({ id: item.product_id, slug: item.slug, name: item.name }),
    new Set()
  );
  expect(items[0]).toMatchObject({
    id: 'santa-server-line',
    isSantaOffer: true,
    max_quantity: 1,
  });
  expect(
    nativeCartInput({ ...item, isSantaOffer: true, quantity: 3 })
  ).toMatchObject({
    isSantaOffer: true,
    quantity: 1,
  });
});

it('restores the selected finish image when reloading a cart without a local thumbnail', async () => {
  const snapshot = {
    merchantId: 'merchant-a',
    cartId: 'cart',
    version: 1,
    state: 'active' as const,
    currency: 'NGN',
    subtotalMinor: 600,
    totalMinor: 600,
    estimatedTotals: false,
    expiresAt: '2099-01-01T00:00:00Z',
    lines: [
      {
        id: 'line',
        item: nativeCartInput(item).item,
        quantity: 1,
        unitPriceMinor: 600,
        lineTotalMinor: 600,
      },
    ],
  };
  const load = async () => ({
    id: item.product_id,
    name: 'Phone',
    slug: 'phone',
    image: 'red.jpg',
    color_images: { blue: ['blue.jpg'] },
  });
  const restored = await hydrateNativeCart(snapshot, [], load);
  expect(restored.items[0]).toMatchObject({
    color: 'Blue',
    storage: '128GB',
    image_url: 'blue.jpg',
    price: 6,
  });
});
