import { expect, it } from 'vitest';
import { comparisonPriceOrder } from './comparison-price-order';

const low = { id: 'a', price: 100 };
const high = { id: 'b', price: 200 };

it('identifies the lower starting price in original target order', () => {
  expect(comparisonPriceOrder(['a', 'b'], [high, low])).toEqual({
    lowerStartingPriceIndex: 0,
  });
  expect(comparisonPriceOrder(['b', 'a'], [low, high])).toEqual({
    lowerStartingPriceIndex: 1,
  });
});

it('does not rank incomplete, duplicated or unrelated cards', () => {
  for (const ids of [[], ['a'], ['a', 'a'], ['a', 'c'], ['a', 'b', 'c']])
    expect(comparisonPriceOrder(ids, [low, high])).toEqual({});
  for (const cards of [[], [low], [low, low], [low, high, high]])
    expect(comparisonPriceOrder(['a', 'b'], cards)).toEqual({});
});

it.each([
  null,
  undefined,
  0,
  -1,
  100,
  Number.NaN,
  Number.POSITIVE_INFINITY,
])('withholds relative order for an invalid or tied price of %s', (price) => {
  expect(comparisonPriceOrder(['a', 'b'], [low, { id: 'b', price }])).toEqual(
    {}
  );
});
