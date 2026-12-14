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
