import { describe, expect, it, vi } from 'vitest';
import { applyReviewSort } from './apply-review-sort';

describe('applyReviewSort', () => {
  const makeQuery = () => {
    const calls: [string, { ascending?: boolean } | undefined][] = [];
    const query = {
      order: vi.fn((col: string, opts?: { ascending?: boolean }) => {
        calls.push([col, opts]);
        return query;
      }),
      calls,
    };
    return query;
  };

  it('sorts highest, lowest, helpful, oldest, and newest accurately', () => {
    expect(applyReviewSort(makeQuery(), 'highest').calls).toEqual([
      ['rating', { ascending: false }],
      ['created_at', { ascending: false }],
    ]);
    expect(applyReviewSort(makeQuery(), 'lowest').calls).toEqual([
      ['rating', { ascending: true }],
      ['created_at', { ascending: false }],
    ]);
    expect(applyReviewSort(makeQuery(), 'helpful').calls).toEqual([
      ['helpful_count', { ascending: false }],
      ['created_at', { ascending: false }],
    ]);
    expect(applyReviewSort(makeQuery(), 'oldest').calls).toEqual([
      ['created_at', { ascending: true }],
    ]);
    expect(applyReviewSort(makeQuery(), 'newest').calls).toEqual([
      ['created_at', { ascending: false }],
    ]);
  });
});
