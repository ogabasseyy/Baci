import type { ReactNode } from 'react';
import type { TipTapNode } from './blog-tiptap-node';
import {
  findInArticleAdInsertIndex,
  findInArticleAdInsertIndices,
} from './find-in-article-ad-insert-index';

interface BlogDocWithOptionalAdProps {
  doc: TipTapNode;
  inArticleAdSlot?: ReactNode;
  renderInArticleAdSlot?: (slotIndex: number) => ReactNode;
  renderNode: (node: TipTapNode, nodePath: string, index: number) => ReactNode;
}

/**
 * Renders a TipTap `doc` tree, optionally injecting spaced mid-article ad slots
 * (via `renderInArticleAdSlot`) or a single `inArticleAdSlot` after the 3rd
 * non-empty paragraph on long articles. On mobile, `-mx-6` reclaims the article
 * card's horizontal padding and `min-[340px]:flex` keeps `300px` creatives
 * hidden on `<340px` screens so they are never clipped.
 */
export function BlogDocWithOptionalAd({
  doc,
  inArticleAdSlot,
  renderInArticleAdSlot,
  renderNode,
}: BlogDocWithOptionalAdProps) {
  const topLevelNodes = doc.content ?? [];
  const insertIndices = renderInArticleAdSlot
    ? findInArticleAdInsertIndices(topLevelNodes, true)
    : (() => {
        const single = findInArticleAdInsertIndex(
          topLevelNodes,
          Boolean(inArticleAdSlot)
        );
        return single >= 0 ? [single] : [];
      })();

  if (insertIndices.length === 0) {
    return <>{renderNode(doc, '0', 0)}</>;
  }

  const slotIndexByBlock = new Map<number, number>(
    insertIndices.map((blockIndex, slotIndex) => [blockIndex, slotIndex])
  );

  return (
    <div className="space-y-4">
      {topLevelNodes.map((child, i) => {
        const slotIndex = slotIndexByBlock.get(i);
        const adNode =
          slotIndex !== undefined
            ? renderInArticleAdSlot
              ? renderInArticleAdSlot(slotIndex)
              : inArticleAdSlot
            : null;

        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: TipTap sibling nodes do not expose stable ids; document order defines render identity.
          <div key={`${child.type}-${i}`} className="contents">
            {renderNode(child, `0.${i}`, i)}
            {adNode ? (
              <div className="not-prose -mx-6 my-8 hidden justify-center min-[340px]:flex sm:mx-0">
                {adNode}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
