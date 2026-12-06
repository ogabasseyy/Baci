import { describe, expect, it } from 'vitest';
import type { TipTapNode } from './blog-tiptap-node';
import {
  findInArticleAdInsertIndex,
  findInArticleAdInsertIndices,
} from './find-in-article-ad-insert-index';

const nonEmptyPara = (): TipTapNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: 'Copy' }],
});

const emptyPara = (): TipTapNode => ({
  type: 'paragraph',
  content: [],
});

describe('findInArticleAdInsertIndex', () => {
  it('returns -1 when no ad slot is provided or fewer than 5 blocks exist', () => {
    const fiveParas = Array.from({ length: 5 }, nonEmptyPara);
    expect(findInArticleAdInsertIndex(fiveParas, false)).toBe(-1);
    expect(findInArticleAdInsertIndex(fiveParas.slice(0, 4), true)).toBe(-1);
    expect(findInArticleAdInsertIndex(undefined, true)).toBe(-1);
  });

  it('skips empty paragraphs and returns the index of the 3rd non-empty paragraph', () => {
    const nodes: TipTapNode[] = [
      nonEmptyPara(),
      emptyPara(),
      nonEmptyPara(),
      nonEmptyPara(),
      nonEmptyPara(),
    ];
    expect(findInArticleAdInsertIndex(nodes, true)).toBe(3);
  });

  it('returns -1 when the 3rd non-empty paragraph is the final block', () => {
    const nodes: TipTapNode[] = [
      emptyPara(),
      emptyPara(),
      nonEmptyPara(),
      nonEmptyPara(),
      nonEmptyPara(),
    ];
    expect(findInArticleAdInsertIndex(nodes, true)).toBe(-1);
  });

  it('returns spaced multi-slot indices after paragraphs #3, #11, #19, and #27 (capped at 4) while leaving trailing breathing room before the post-end ad', () => {
    const thirtyParas = Array.from({ length: 30 }, nonEmptyPara);
    expect(findInArticleAdInsertIndices(thirtyParas, true)).toEqual([
      2, 10, 18, 26,
    ]);

    const fortyParas = Array.from({ length: 40 }, nonEmptyPara);
    expect(findInArticleAdInsertIndices(fortyParas, true)).toHaveLength(4);

    // 12 non-empty paragraphs: #11 is index 10, which is length - 2 (not < length - 2),
    // so only #3 renders to avoid stacking directly above the end-of-post unit.
    const twelveParas = Array.from({ length: 12 }, nonEmptyPara);
    expect(findInArticleAdInsertIndices(twelveParas, true)).toEqual([2]);

    // 13 non-empty paragraphs: index 10 has 2 trailing paragraphs after it -> [2, 10].
    const thirteenParas = Array.from({ length: 13 }, nonEmptyPara);
    expect(findInArticleAdInsertIndices(thirteenParas, true)).toEqual([2, 10]);
  });
});
