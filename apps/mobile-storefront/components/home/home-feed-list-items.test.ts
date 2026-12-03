import type { Product } from '@/types/product';
import { buildHomeFeedItems } from './home-feed-list-items';

const products: Product[] = ['second', 'first'].map((id) => ({
  id,
  name: id,
  slug: id,
  price: 1000,
  image: '',
  images: [],
}));
const productItems = products.map((product) => ({ kind: 'product', product }));

it.each([
  false,
  true,
])('omits the pagination sentinel for an empty feed (hasMore: %s)', (hasMore) => {
  expect(buildHomeFeedItems([], hasMore, 'feed', true)).toEqual([]);
});

it('preserves product order without a pagination sentinel on the last page', () => {
  expect(buildHomeFeedItems(products, false, 'feed')).toEqual(productItems);
});

it.each([
  'before-reset',
  'after-reset',
])('appends a sentinel scoped to feed reset key %s', (key) => {
  expect(buildHomeFeedItems(products, true, key)).toEqual([
    ...productItems,
    { kind: 'product-list-end', id: `home-feed-product-list-end-${key}` },
  ]);
});

it('places the inline ad after 6 products and preserves column indices on subsequent products', () => {
  const eightProducts: Product[] = Array.from({ length: 8 }, (_, idx) => ({
    id: `p${idx + 1}`,
    name: `P${idx + 1}`,
    slug: `p${idx + 1}`,
    price: 1000,
    image: '',
    images: [],
  }));

  const result = buildHomeFeedItems(eightProducts, false, 'r1', true);
  expect(result[6]).toEqual({
    kind: 'in-feed-ad',
    id: 'home-feed-in-feed-ad-r1',
  });
  expect(result[7]).toEqual({
    kind: 'product',
    product: eightProducts[6],
    columnIndex: 0,
  });
  expect(result[8]).toEqual({
    kind: 'product',
    product: eightProducts[7],
    columnIndex: 1,
  });
});
