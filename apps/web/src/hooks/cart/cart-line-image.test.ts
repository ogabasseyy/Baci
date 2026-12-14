import { expect, it } from 'vitest';
import { lineImage } from './cart-line-image';

it('binds the chosen photo to both product and variant before falling back to a colour gallery', () => {
  const item = {
    productId: 'phone',
    variantId: 'y',
    options: { color: 'Yellow' },
  };
  const yellow = 'https://cdn.example.test/yellow.jpg';
  const variant = {
    product_id: 'phone',
    attributes: { color: 'Yellow' },
    primary_image: yellow,
    images: [],
  };
  const photos = new Map([['y', variant]]);
  expect(lineImage(item, photos)).toBe(yellow);
  expect(lineImage({ ...item, productId: 'other' }, photos)).toBeUndefined();
  expect(lineImage({ ...item, variantId: 'other' }, photos)).toBeUndefined();
  expect(lineImage(item, null, { Yellow: [yellow] })).toBe(yellow);
});
