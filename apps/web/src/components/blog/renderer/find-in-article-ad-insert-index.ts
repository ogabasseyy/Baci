import type { TipTapNode } from './blog-tiptap-node';

export const FIRST_IN_ARTICLE_AD_PARAGRAPH = 3;
export const IN_ARTICLE_AD_PARAGRAPH_INTERVAL = 8;
export const MAX_IN_ARTICLE_AD_SLOTS = 4;

/**
 * Computes top-level block indices after which mid-article ads should be
 * injected given a boolean mask indicating which blocks are non-empty
 * paragraphs.
 *
 * - First slot: after paragraph #3 (`i < totalBlocks - 1`), staying well below
 *   the LCP hero/intro window.
 * - Subsequent slots: every 8 additional non-empty paragraphs (#11, #19, #27),
 *   capped at 4 mid-article slots and requiring at least 2 trailing blocks
 *   (`i < totalBlocks - 2`) so an inline ad never stacks directly above the
 *   post-end ad unit.
 */
export function findInArticleAdInsertIndicesFromParagraphMask(
  isNonEmptyParagraph: readonly boolean[] | undefined,
  hasAdSlot: boolean
): number[] {
  if (!hasAdSlot || !isNonEmptyParagraph || isNonEmptyParagraph.length < 5) {
    return [];
  }

  const totalBlocks = isNonEmptyParagraph.length;
  const indices: number[] = [];
  let nonEmptyParagraphCount = 0;

  for (let i = 0; i < totalBlocks; i += 1) {
    if (!isNonEmptyParagraph[i]) {
      continue;
    }

    nonEmptyParagraphCount += 1;

    if (
      nonEmptyParagraphCount === FIRST_IN_ARTICLE_AD_PARAGRAPH &&
      i < totalBlocks - 1
    ) {
      indices.push(i);
    } else if (
      indices.length > 0 &&
      nonEmptyParagraphCount > FIRST_IN_ARTICLE_AD_PARAGRAPH &&
      (nonEmptyParagraphCount - FIRST_IN_ARTICLE_AD_PARAGRAPH) %
        IN_ARTICLE_AD_PARAGRAPH_INTERVAL ===
        0 &&
      i < totalBlocks - 2
    ) {
      indices.push(i);
    }

    if (indices.length >= MAX_IN_ARTICLE_AD_SLOTS) {
      break;
    }
  }

  return indices;
}

export function findInArticleAdInsertIndices(
  topLevelNodes: TipTapNode[] | undefined,
  hasAdSlot: boolean
): number[] {
  if (!hasAdSlot || !topLevelNodes || topLevelNodes.length < 5) {
    return [];
  }

  const mask = topLevelNodes.map(
    (candidate) =>
      candidate?.type === 'paragraph' &&
      Boolean(candidate.content && candidate.content.length > 0)
  );

  return findInArticleAdInsertIndicesFromParagraphMask(mask, hasAdSlot);
}

/**
 * Returns the first mid-article ad insertion index (after the 3rd non-empty
 * paragraph on posts with >= 5 blocks, never as the trailing element), or -1.
 */
export function findInArticleAdInsertIndex(
  topLevelNodes: TipTapNode[] | undefined,
  hasAdSlot: boolean
): number {
  return findInArticleAdInsertIndices(topLevelNodes, hasAdSlot)[0] ?? -1;
}
