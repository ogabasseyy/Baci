import type {
  StorefrontAgentUiEvent,
  StorefrontAgentUiProduct,
} from '@baci/shared/contracts/storefront-agent-ui';
import { getChatDisplayProducts } from './get-chat-display-products';

const phone: StorefrontAgentUiProduct = {
  id: 'one',
  slug: 'iPhone-11.midnight',
  name: 'iPhone 11',
  price: 250000,
  brand: null,
  category: null,
  description: null,
  imageUrl: null,
  manageStock: true,
  hasVariants: true,
  stock: 1,
};
const event = (
  products: StorefrontAgentUiProduct[]
): StorefrontAgentUiEvent => ({
  type: 'present_products',
  intent: 'details',
  title: 'Phones',
  products,
});

it('keeps the product link and discards the legacy HTTP thumbnail', () => {
  expect(
    getChatDisplayProducts([
      event([{ ...phone, imageUrl: 'http://example.com/phone.jpg' }]),
    ])
  ).toEqual([phone]);
});

it('keeps real catalog paths in display order and shows each product once', () => {
  const second = { ...phone, id: 'two', slug: 'galaxy-s24.ultra' };
  expect(
    getChatDisplayProducts([event([phone, second]), event([phone])]).map(
      ({ slug }) => slug
    )
  ).toEqual(['iPhone-11.midnight', 'galaxy-s24.ultra']);
});

it('uses the newest complete card when a verified product changes route', () => {
  const updated = {
    ...phone,
    name: 'iPhone 11 128GB',
    slug: 'iphone-11-128gb',
    price: 500000,
    stock: 1,
  };
  const other = { ...phone, id: 'two', slug: 'galaxy-s24.ultra' };
  expect(
    getChatDisplayProducts([event([phone, other]), event([updated])])
  ).toEqual([updated, other]);
});

it('updates stock and price for a repeated route without changing its display position', () => {
  const updated = { ...phone, price: 350000, stock: 0 };
  const second = { ...phone, id: 'two', slug: 'galaxy-s24.ultra' };
  expect(
    getChatDisplayProducts([event([phone, second]), event([updated])])
  ).toEqual([updated, second]);
});

it.each([
  null,
  '.',
  '..',
  '../checkout',
  'a..b',
  'a/b',
  '.iphone',
  '_iphone',
  'iphone.',
  'iphone_',
  'a'.repeat(256),
])('drops an invalid native route segment %s', (slug) => {
  expect(getChatDisplayProducts([event([{ ...phone, slug }])])).toEqual([]);
});

it('accepts a valid path at the versioned contract limit', () => {
  const slug = 'a'.repeat(255);
  expect(getChatDisplayProducts([event([{ ...phone, slug }])])[0]?.slug).toBe(
    slug
  );
});

it('uses a product UUID as its native route when the catalog has no slug', () => {
  const id = '123e4567-e89b-12d3-a456-426614174000';
  const products = getChatDisplayProducts([
    event([{ ...phone, id, slug: null }]),
  ]);
  expect(products[0]).toMatchObject({ id, slug: id });
});

it.each([
  'dell-–-xps',
  'Téléphone-écran',
  'téléphone',
  'dell--xps',
])('preserves the catalog spelling of safe route %s', (slug) => {
  expect(getChatDisplayProducts([event([{ ...phone, slug }])])[0]?.slug).toBe(
    slug
  );
});

it('counts a rejected route even if another card has the same product ID', () => {
  const dropped = jest.fn();
  const invalid = { ...phone, slug: '../checkout' };
  expect(getChatDisplayProducts([event([phone, invalid])], dropped)).toEqual([
    phone,
  ]);
  expect(dropped).toHaveBeenCalledTimes(1);
});
