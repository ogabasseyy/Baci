import { expect, it, vi } from 'vitest';
import { createClient } from '@/lib/supabase/client';

vi.mock('@/lib/supabase/client', () => ({ createClient: vi.fn() }));

import { fetchCartVariantPhotos } from './fetch-cart-variant-photos';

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

it('avoids calling the RPC when there are no variants', async () => {
  const rpc = vi.fn();
  vi.mocked(createClient).mockReturnValue({ rpc } as never);
  expect(await fetchCartVariantPhotos([{ productId: 'p' }])).toEqual(new Map());
  expect(rpc).not.toHaveBeenCalled();
});

it('requests a single filtered batch for a full cart across twenty 128-variant products', async () => {
  const items = Array.from({ length: 20 }, (_, i) => ({
    productId: `p-${i}`,
    variantId: `v-${i}-127`,
  }));
  const variants = items.flatMap(({ productId }, i) =>
    Array.from({ length: 128 }, (_, j) => ({
      id: `v-${i}-${j}`,
      product_id: productId,
    }))
  );
  const query = {
    select: vi.fn().mockReturnThis(),
    retry: vi.fn().mockReturnThis(),
    abortSignal: vi.fn().mockReturnThis(),
    in: vi.fn((_column: string, ids: string[]) => ({
      data: variants.filter((row) => ids.includes(row.id)),
      error: null,
    })),
  };
  const rpc = vi.fn(() => query);
  vi.mocked(createClient).mockReturnValue({ rpc } as never);
  const photos = await fetchCartVariantPhotos(items);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(query.in).toHaveBeenCalledWith(
    'id',
    items.map((item) => item.variantId)
  );
  expect(photos?.size).toBe(20);
  expect(query.retry).toHaveBeenCalledWith(false);
});
