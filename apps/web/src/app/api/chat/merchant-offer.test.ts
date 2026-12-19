import { expect, it } from 'vitest';
import { merchantOffer } from './merchant-offer';

const item = {
  id: crypto.randomUUID(),
  name: 'Cotton shirt',
  status: 'active',
  stock: 4,
  price: 1000,
  brand: null,
  category: 'Clothing',
  description: null,
  image_url: null,
  manage_stock: true,
};
it('can only quote the selected merchant SKU while it remains sellable', () => {
  const sku = {
    id: crypto.randomUUID(),
    product_id: item.id,
    attributes: { Size: 'M' },
    stock_quantity: 1,
    price_override: 1800,
  };
  const cheaper = {
    ...sku,
    id: crypto.randomUUID(),
    attributes: { Size: 'S' },
    price_override: 1100,
  };
  const parent = { ...item, has_variants: true };
  expect(
    merchantOffer(parent, [cheaper, sku], { variantId: sku.id })
  ).toMatchObject({ price: 1800, variant_id: sku.id });
  expect(
    merchantOffer(parent, [cheaper, { ...sku, stock_quantity: 0 }], {
      variantId: sku.id,
    })
  ).toBeUndefined();
  expect(
    merchantOffer(parent, [cheaper], { variantId: sku.id })
  ).toBeUndefined();
});
it('keeps simple listing minimum quantities and custom option constraints separate', () => {
  expect(merchantOffer(item, [], {})).toBe(item);
  expect(
    merchantOffer({ ...item, minimum_order_quantity: 5 }, [], {})
  ).toBeUndefined();
  expect(
    merchantOffer(item, [], { matchesAttributes: () => true })
  ).toBeUndefined();
});

it.each([
  null,
  false,
])('rejects an unresolved condition even when the offer flag is %s', (flag) => {
  expect(
    merchantOffer(
      {
        ...item,
        available_conditions: ['new', 'used'],
        has_condition_offers: flag,
      },
      [],
      {}
    )
  ).toBeUndefined();
  expect(
    merchantOffer(
      {
        ...item,
        available_conditions: ['New', 'new'],
        has_condition_offers: flag,
      },
      [],
      {}
    )
  ).toMatchObject({ price: 1000 });
});

it.each([
  [
    ' https://example.org/blue.png ',
    ['https://example.org/blue2.png'],
    'https://example.org/blue.png',
  ],
  [
    '  ',
    [' ', 'https://example.org/blue2.png'],
    'https://example.org/blue2.png',
  ],
  [null, [], null],
] as const)('keeps the selected SKU and its own image together for %j', (primary_image, images, expected) => {
  const parent = {
    ...item,
    has_variants: true,
    image_url: 'https://example.org/red.png',
  };
  const variant = {
    id: crypto.randomUUID(),
    product_id: item.id,
    stock_quantity: 1,
    price_override: 1800,
    attributes: { Color: 'Blue' },
    primary_image,
    images,
  };
  expect(
    merchantOffer(parent, [variant], { variantId: variant.id })
  ).toMatchObject({ variant_id: variant.id, price: 1800, image_url: expected });
});
