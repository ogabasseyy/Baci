import { expect, it } from 'vitest';
import type { LiveRankOrderingKey } from './live-rank';
import {
  binarySearchEntries,
  compareLiveRankKeys,
  findRangeIndexForKey,
} from './live-rank-order';

it('selects exact published positions within a tie and at a range boundary', () => {
  const first: LiveRankOrderingKey = {
    score: 10,
    elapsedMs: 2,
    submittedAtMs: 3,
    attemptId: 'first',
  };
  const next = { ...first, attemptId: 'next' };
  const slow = { ...first, attemptId: 'slow', elapsedMs: 3 };
  const ranges = [{ maxKey: next }, { maxKey: slow }];

  expect(compareLiveRankKeys(first, next)).toBeLessThan(0);
  expect(findRangeIndexForKey(ranges, next)).toBe(0);
  expect(findRangeIndexForKey(ranges, slow)).toBe(1);
  expect(binarySearchEntries([first, next], next)).toEqual({
    found: true,
    index: 1,
  });
  expect(binarySearchEntries([first, next], slow)).toEqual({
    found: false,
    index: 2,
  });
});
