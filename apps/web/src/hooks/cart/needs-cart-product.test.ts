import { expect, it } from 'vitest';
import { cartProductForLine } from './cart-product-for-line';
import { needsCartProduct } from './needs-cart-product';
import { cartItem, cartLine } from './shared-cart-provisioning.test-support';

const black = 'https://cdn.example.test/black.avif';
const yellow = 'https://cdn.example.test/yellow.avif';

function line(color: string, variantId?: string) {
  return cartLine({
    id: `line-${color}`,
    item: {
      productId: 'prod-1',
      variantId,
      options: { color, storage: '256GB' },
    },
  });
}
it('defers a missing variant and stops retrying once its photo arrives', () => {
  const item = line('Yellow', 'y').item;
  const parent = cartItem({ image: black });
  const waiting = cartProductForLine(item, parent, new Map());
  expect(waiting.image).toBe('/placeholder.png');
  expect(needsCartProduct(item, waiting)).toBe(false);
  const fresh = cartProductForLine(
    item,
    parent,
    new Map([
      [
        'y',
        {
          product_id: parent.id,
          attributes: { color: 'Yellow' },
          primary_image: yellow,
          images: [],
        },
      ],
    ]),
    waiting
  );
  expect(fresh.image).toBe(yellow);
  expect(needsCartProduct(item, fresh)).toBe(false);
});

it('requests an unknown product and leaves plain cached products alone', () => {
  const item = { productId: 'prod-1' };
  expect(needsCartProduct(item)).toBe(true);
  expect(needsCartProduct(item, cartItem({ image: black }))).toBe(false);
});
