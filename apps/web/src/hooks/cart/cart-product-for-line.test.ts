import { expect, it, vi } from 'vitest';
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
it('retains a verified selection during an outage and retries after the recovery window', () => {
  const item = line('Yellow', 'y').item;
  const parent = cartItem({ image: black, imageLarge: black });
  const selected = cartProductForLine(
    item,
    parent,
    new Map([
      [
        'y',
        {
          product_id: 'prod-1',
          primary_image: yellow,
          images: [],
          attributes: { color: 'Yellow' },
        },
      ],
    ])
  );
  expect(selected.image).toBe(yellow);
  const offline = cartProductForLine(item, parent, null, selected);
  expect(offline).toMatchObject({ image: yellow, imageLarge: yellow });
  expect(needsCartProduct(item, offline)).toBe(false);
  for (const previous of [
    parent,
    { ...selected, id: 'other' },
    { ...selected, image: 'javascript:bad' },
    { ...selected, cartImageSelection: { color: 'Black', variantId: 'y' } },
    {
      ...selected,
      cartImageSelection: { color: 'Yellow', variantId: 'other' },
    },
  ]) {
    expect(cartProductForLine(item, parent, null, previous).image).toBe(
      '/placeholder.png'
    );
  }
});

it('retains the verified image when only quoting or case changed during an outage', () => {
  const item = line('Yellow', 'y').item;
  const parent = cartItem({ image: black, imageLarge: black });
  const verified = cartItem({
    image: yellow,
    cartImageSelection: { color: ' "YELLOW" ', variantId: 'y' },
  });
  expect(cartProductForLine(item, parent, null, verified).image).toBe(yellow);
});

it('never borrows the parent photo for variant-only lines when lookup fails', () => {
  const item = { productId: 'prod-1', variantId: 'y' };
  const parent = cartItem({ image: black, imageLarge: black });
  const offline = cartProductForLine(item, parent, null);
  expect(offline).toMatchObject({
    image: '/placeholder.png',
    imageLarge: '/placeholder.png',
  });
  expect(needsCartProduct(item, offline)).toBe(false);
});
it('retains a verified colour-only gallery during an outage and retries it', () => {
  const item = line('Yellow').item;
  const parent = cartItem({ image: black });
  const good = cartProductForLine(
    item,
    { ...parent, color_images: { Yellow: [yellow] } },
    new Map()
  );
  const unavailable = { ...parent, cartImageResolved: false };
  const offline = cartProductForLine(item, unavailable, new Map(), good);
  expect(offline.image).toBe(yellow);
  expect(needsCartProduct(item, offline)).toBe(false);
  expect(
    cartProductForLine(line('Red').item, unavailable, new Map(), good).image
  ).toBe('/placeholder.png');
  expect(
    cartProductForLine(line('Yellow', 'id').item, unavailable, null, good).image
  ).toBe('/placeholder.png');
});
it('finishes hydration when a matching gallery covers a missing variant row', () => {
  const item = line('Yellow', 'y').item;
  const parent = {
    ...cartItem({ image: black }),
    color_images: { Yellow: [yellow] },
  };
  const result = cartProductForLine(item, parent, new Map());
  expect(result.image).toBe(yellow);
  expect(needsCartProduct(item, result)).toBe(false);
});

it('backs off and retries a colour without a usable photo even if its variant exists', () => {
  vi.useFakeTimers();
  try {
    const parent = {
      ...cartItem({ image: black }),
      color_images: { Black: [black] },
    };
    const rows = new Map([
      [
        'y',
        {
          product_id: parent.id,
          attributes: { color: 'Yellow' },
          primary_image: 'javascript:bad',
          images: [],
        },
      ],
    ]);
    for (const item of [line('Yellow', 'y').item, line('Yellow').item]) {
      const waiting = cartProductForLine(item, parent, rows);
      expect(waiting.image).toBe('/placeholder.png');
      expect(needsCartProduct(item, waiting)).toBe(false);
      vi.advanceTimersByTime(30000);
      expect(needsCartProduct(item, waiting)).toBe(true);
      const fixed = cartProductForLine(
        item,
        { ...parent, color_images: { Yellow: [yellow] } },
        rows,
        waiting
      );
      expect(fixed.image).toBe(yellow);
      expect(needsCartProduct(item, fixed)).toBe(false);
    }
  } finally {
    vi.useRealTimers();
  }
});
it('discards raw gallery data from both fresh and pre-fix products', () => {
  const item = line('Yellow', 'y').item;
  const previous = cartItem({ image: black, color_images: { Black: [black] } });
  const next = cartProductForLine(
    item,
    { ...previous, color_images: { Yellow: [yellow] } },
    new Map(),
    previous
  );
  expect(next.image).toBe(yellow);
  expect(next).not.toHaveProperty('color_images');
});
it('backs off failed lookups for thirty seconds and then retries', () => {
  vi.useFakeTimers();
  try {
    const parent = cartItem({ image: black });
    for (const item of [line('Yellow', 'y').item, line('Yellow').item]) {
      const offline = cartProductForLine(
        item,
        { ...parent, cartImageResolved: false },
        null
      );
      expect(needsCartProduct(item, offline)).toBe(false);
      vi.advanceTimersByTime(29999);
      expect(needsCartProduct(item, offline)).toBe(false);
      vi.advanceTimersByTime(1);
      expect(needsCartProduct(item, offline)).toBe(true);
    }
  } finally {
    vi.useRealTimers();
  }
});

it('shares the product photo only for a verified non-colour variant', () => {
  const item = {
    productId: 'prod-1',
    variantId: 'v',
    options: { storage: '128GB' },
  };
  const parent = cartItem({ image: black, imageLarge: black });
  const variant = {
    product_id: 'prod-1',
    attributes: { storage: '128GB' },
    primary_image: null,
    images: [],
  };
  const result = cartProductForLine(item, parent, new Map([['v', variant]]));
  expect(result).toMatchObject({
    image: black,
    imageLarge: black,
    cartImageResolved: true,
  });
  for (const row of [
    { ...variant, product_id: 'other' },
    { ...variant, attributes: { Colour: 'Yellow' } },
    { ...variant, attributes: null },
  ]) {
    expect(cartProductForLine(item, parent, new Map([['v', row]])).image).toBe(
      '/placeholder.png'
    );
  }
  expect(cartProductForLine(item, parent, new Map()).image).toBe(
    '/placeholder.png'
  );
});
