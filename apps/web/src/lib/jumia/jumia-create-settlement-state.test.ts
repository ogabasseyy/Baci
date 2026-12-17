import { describe, expect, it } from 'vitest';
import { id, work } from './jumia-create-settlement.test-fixtures';
import {
  initialJumiaCreateCheckpoint,
  unresolvedJumiaCreateItem,
} from './jumia-create-settlement-state';

describe('initialJumiaCreateCheckpoint', () => {
  it('starts each attempt with a fresh unspent feed checkpoint', () => {
    const initial = initialJumiaCreateCheckpoint();
    const expected = { stage: 'feed', revision: 0, spent: 0, issue: null };
    expect(initial).toEqual(expected);
    expect(initialJumiaCreateCheckpoint()).not.toBe(initial);
  });
});

describe('unresolvedJumiaCreateItem', () => {
  it('keeps the exact item identity without exposing catalog matching fields', () => {
    const [item] = work().items;
    expect(unresolvedJumiaCreateItem(item, 'read-budget')).toEqual({
      kind: 'unresolved',
      itemId: item.itemId,
      sellerSku: item.sellerSku,
      reason: 'read-budget',
      feedProductId: null,
    });
  });

  it('preserves a conflicting feed product hint without turning it into a created identity', () => {
    const [item] = work().items;
    expect(unresolvedJumiaCreateItem(item, 'catalog-conflict', id(9))).toEqual({
      kind: 'unresolved',
      itemId: item.itemId,
      sellerSku: item.sellerSku,
      reason: 'catalog-conflict',
      feedProductId: id(9),
    });
  });
});
