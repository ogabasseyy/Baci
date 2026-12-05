import { expect, it } from 'vitest';
import { readShoppingStateHeader } from './read-shopping-state-header';

it('accepts only a small state with recognized fields and rejects client-supplied prices', () => {
  const state = { version: 1, targets: [], budget: null };
  expect(
    readShoppingStateHeader(encodeURIComponent(JSON.stringify(state)))
  ).toEqual(state);
  expect(
    readShoppingStateHeader(
      encodeURIComponent(JSON.stringify({ ...state, price: 1 }))
    )
  ).toBeUndefined();
  expect(readShoppingStateHeader('%'.repeat(3600))).toBeUndefined();
});
