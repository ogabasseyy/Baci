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
  const { signal } = new AbortController();
  expect(await verify(merchantId, [[ref], [ref]], signal)).toEqual([
    [{ id: productId, variantId }],
    [{ id: productId, variantId }],
  ]);
  expect(card).toHaveBeenCalledTimes(1);
  expect(card).toHaveBeenCalledWith(
    merchantId,
    { ...ref, price: null },
    'history',
    signal
  );
  card.mockResolvedValue(null);
  expect(await verify(merchantId, [[ref]])).toBeNull();
});

it('skips stale earlier comparisons as a group and retains the latest complete selection', async () => {
  card.mockImplementation(async (_, hint) =>
    hint.id === 'gone'
      ? null
      : { id: hint.id, selection: { variant_id: variantId } }
  );
  const stale = [{ ...ref, id: 'gone' }, ref];
  expect(await verify(merchantId, [stale, [ref]])).toEqual([
    [{ id: productId, variantId }],
  ]);
  expect(await verify(merchantId, [[ref], stale])).toBeNull();
});
it('bounds lookups to the six most recent choices without splitting groups', async () => {
  card.mockClear().mockImplementation(async (_, hint) => ({
    id: hint.id,
    selection: { variant_id: variantId },
  }));
  const groups = ['a', 'b', 'c', 'd'].map((prefix) =>
    [1, 2].map((i) => ({ ...ref, id: prefix + i }))
  );
  expect(await verify(merchantId, groups)).toEqual(
    groups.slice(1).map((group) => group.map(({ id }) => ({ id, variantId })))
  );
  expect(card).toHaveBeenCalledTimes(6);
});
