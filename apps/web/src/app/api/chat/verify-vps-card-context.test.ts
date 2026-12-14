import { expect, it, vi } from 'vitest';
import {
  merchantId,
  productId,
  variantId,
} from '@/lib/chatwoot/product-card-projection.test-support';
import { verifyVpsCardContext as verify } from './verify-vps-card-context';

const card = vi.hoisted(() => vi.fn());
vi.mock('./ogabassey-vps-card', () => ({ ogabasseyVpsCard: card }));
const ref = { id: productId, variantId, slug: 'iphone-11' };
it('rechecks earlier selections for the resolved merchant only once per unique choice and strips slugs', async () => {
  card.mockResolvedValue({
    id: productId,
    selection: { variant_id: variantId },
  });
  expect(await verify(merchantId, [[ref], [ref]])).toEqual([
    [{ id: productId, variantId }],
    [{ id: productId, variantId }],
  ]);
  expect(card).toHaveBeenCalledTimes(1);
  expect(card).toHaveBeenCalledWith(
    merchantId,
    { ...ref, price: null },
    'history'
  );
  card.mockResolvedValue(null);
  expect(await verify(merchantId, [[ref]])).toBeNull();
});
