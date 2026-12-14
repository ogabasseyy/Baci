import { expect, it } from 'vitest';
import { canAddVerifiedVariant as canAdd } from './can-add-verified-variant';

it('compares one SKU across multiple lines without capping untracked stock', () => {
  const product = {
    id: 'p',
    image: 'red',
    price: 20,
    stock: 2,
    manage_stock: true,
  };
  const row = { ...product, variantId: 'sku', quantity: 1 };
  expect(canAdd([row, row], product, 'sku', 1)).toBe(false);
  expect(canAdd([row, row], product, 'other', 1)).toBe(true);
  expect(
    canAdd([row, row], { ...product, manage_stock: false }, 'sku', 1)
  ).toBe(true);
  expect(canAdd([row], { ...product, price: 21 }, 'sku', 1)).toBe(false);
  expect(canAdd([row], { ...product, image: 'blue' }, 'sku', 1)).toBe(false);
});

it('recognises the same CDN asset without accepting another finish, host or image revision', () => {
  const image = 'https://cdn.ogabassey.com/core-assets/products/yellow.png?v=1';
  const product = { id: 'p', price: 30, image, stock: 3, manage_stock: true };
  const accepts = (url: string) =>
    canAdd(
      [{ ...product, image: url, variantId: 'y', quantity: 1 }],
      product,
      'y',
      1
    );
  expect(
    accepts(
      image.replace(
        '/core-assets/',
        '/image/width=384,quality=75,format=jpeg/core-assets/'
      )
    )
  ).toBe(true);
  expect(
    accepts('/cdn-image/width=384/core-assets/products/yellow.png?v=1')
  ).toBe(true);
  expect(accepts(image.replace('yellow', 'red'))).toBe(false);
  expect(accepts(image.replace('v=1', 'v=2'))).toBe(false);
  expect(
    accepts(image.replace('cdn.ogabassey.com', 'images.example.com'))
  ).toBe(false);
});
