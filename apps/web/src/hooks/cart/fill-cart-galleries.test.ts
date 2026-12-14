import { expect, it, vi } from 'vitest';
import { createClient } from '@/lib/supabase/client';

vi.mock('@/lib/supabase/client', () => ({ createClient: vi.fn() }));

import { cartProductForLine } from './cart-product-for-line';
import { fillCartGalleries } from './fill-cart-galleries';
import { needsCartProduct } from './needs-cart-product';
import {
  cartItem,
  cartLine,
  MERCHANT_ID,
} from './shared-cart-provisioning.test-support';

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
  expect(needsCartProduct(two, second)).toBe(false);
  expect(second.cartImageRetryAt).toBeGreaterThan(Date.now());
});
