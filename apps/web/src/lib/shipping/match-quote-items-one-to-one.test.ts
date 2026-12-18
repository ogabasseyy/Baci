import { describe, expect, it } from 'vitest';
import { matchQuoteItemsOneToOne } from './match-quote-items-one-to-one';

describe('matchQuoteItemsOneToOne', () => {
  it('returns an empty assignment for empty equal-length inputs', () => {
    expect(matchQuoteItemsOneToOne([], [], () => true)).toEqual([]);
  });

  it('returns null when lengths differ or no complete matching exists', () => {
    expect(matchQuoteItemsOneToOne([1], [1, 2], (a, b) => a === b)).toBeNull();
    expect(
      matchQuoteItemsOneToOne([1, 2], [1, 3], (a, b) => a === b)
    ).toBeNull();
  });

  it('finds a complete one-to-one matching even when greedy matching fails', () => {
    const left = [100.0015, 100.00075, 100];
    const right = [100.00075, 100, 100.0015];
    const assignment = matchQuoteItemsOneToOne(
      left,
      right,
      (a, b) => Math.abs(a - b) <= 0.001
    );

    expect(assignment).not.toBeNull();
    expect(new Set(assignment).size).toBe(3);
    assignment?.forEach((rightIdx, leftIdx) => {
      expect(Math.abs(left[leftIdx] - right[rightIdx])).toBeLessThanOrEqual(
        0.001
      );
    });
  });
});
