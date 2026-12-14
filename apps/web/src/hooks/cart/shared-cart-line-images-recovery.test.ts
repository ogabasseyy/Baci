import { expect, it, vi } from 'vitest';
import { createClient } from '@/lib/supabase/client';
import {
  cartProductForLine,
  fetchCartVariantPhotos,
  fillCartGalleries,
  needsCartProduct,
} from './shared-cart-line-images';
import {
  cartItem,
  cartLine,
  MERCHANT_ID,
} from './shared-cart-provisioning.test-support';

vi.mock('@/lib/supabase/client', () => ({ createClient: vi.fn() }));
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
it('retains a verified selection during an outage and retries on the next snapshot', () => {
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
  expect(needsCartProduct(item, offline)).toBe(true);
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
  expect(needsCartProduct(item, offline)).toBe(true);
});
it('retries only omitted galleries in a successful partial batch', async () => {
  const query = {
    select: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    retry: vi.fn().mockReturnThis(),
    abortSignal: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
  };
  query.eq.mockReturnValueOnce(query).mockResolvedValueOnce({
    data: [{ id: 'prod-1', color_images: { Yellow: [yellow] } }],
    error: null,
  });
  vi.mocked(createClient).mockReturnValue({ from: () => query } as never);
  const one = line('Yellow').item;
  const two = { ...one, productId: 'prod-2' };
  const products = new Map([
    ['prod-1', cartItem({ id: 'prod-1' })],
    ['prod-2', cartItem({ id: 'prod-2' })],
  ]);
  await fillCartGalleries(products, new Map(), [one, two], MERCHANT_ID);
  const a = products.get('prod-1');
  const b = products.get('prod-2');
  if (!a || !b) throw Error('missing product');
  const first = cartProductForLine(one, a, new Map());
  const second = cartProductForLine(two, b, new Map());
  expect(query.retry).toHaveBeenCalledWith(false);
  expect(first.image).toBe(yellow);
  expect(needsCartProduct(one, first)).toBe(false);
  expect(second.image).toBe('/placeholder.png');
  expect(needsCartProduct(two, second)).toBe(true);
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
  expect(needsCartProduct(item, offline)).toBe(true);
  expect(
    cartProductForLine(line('Red').item, unavailable, new Map(), good).image
  ).toBe('/placeholder.png');
  expect(
    cartProductForLine(line('Yellow', 'id').item, unavailable, null, good).image
  ).toBe('/placeholder.png');
});
it('rejects an oversized snapshot before making a variant request', async () => {
  const rpc = vi.fn();
  vi.mocked(createClient).mockReturnValue({ rpc } as never);
  const lines = Array.from({ length: 21 }, (_, i) => ({
    productId: `prod-${i}`,
    variantId: `v-${i}`,
  }));
  expect(await fetchCartVariantPhotos(lines)).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
});

it('retries an omitted variant until the next snapshot supplies its photo', () => {
  const item = line('Yellow', 'y').item;
  const parent = cartItem({ image: black });
  const waiting = cartProductForLine(item, parent, new Map());
  expect(waiting.image).toBe('/placeholder.png');
  expect(needsCartProduct(item, waiting)).toBe(true);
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
