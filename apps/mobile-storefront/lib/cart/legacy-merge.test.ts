import type { CartSnapshot } from '@baci/shared/cart';
import { planNativeLegacyMerge } from './legacy-merge';

const product = '77777777-7777-4777-8777-777777777777';
const saved = {
  lines: [
    {
      id: 'line',
      item: { productId: product },
      quantity: 2,
      unitPriceMinor: 100,
      lineTotalMinor: 200,
    },
  ],
} as CartSnapshot;
const legacy = {
  id: 'old',
  product_id: product,
  name: 'Phone',
  slug: 'phone',
  price: 1,
  quantity: 1,
};
it('merges overlapping identities once using the shared max-quantity rule', () => {
  const result = planNativeLegacyMerge(saved, [legacy]);
  expect(result.ok).toBe(true);
  if (result.ok)
    expect(result.lines).toEqual([
      { item: { productId: product }, quantity: 2 },
    ]);
});
it('preserves attachment conflicts for explicit resolution instead of dropping them', () => {
  const result = planNativeLegacyMerge(saved, [
    { ...legacy, negotiatedPrice: 0.5, negotiationStatus: 'accepted' },
  ]);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.code).toBe('merge_conflict');
});

it('retains the grant for a local Santa line when merging into a different shared cart', () => {
  const santaOfferId = '99999999-9999-4999-8999-999999999999';
  const result = planNativeLegacyMerge({ ...saved, lines: [] }, [
    {
      ...legacy,
      isSantaOffer: true,
      santaOfferId,
      negotiatedPrice: 0.98,
      negotiationStatus: 'accepted',
    },
  ]);
  expect(result).toMatchObject({
    ok: true,
    lines: [
      {
        isSantaOffer: true,
        santaOfferId,
        quantity: 1,
        negotiatedUnitPriceMinor: 98,
      },
    ],
  });
});
