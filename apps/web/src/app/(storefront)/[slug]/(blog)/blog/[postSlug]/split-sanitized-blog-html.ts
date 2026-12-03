import { findInArticleAdInsertIndicesFromParagraphMask } from '@/components/blog/renderer/find-in-article-ad-insert-index';
import type { TocItem } from '@/components/blog/table-of-contents';
import {
  type SanitizedHtml,
  sanitizeForSafeHtml,
} from '@/components/ui/sanitized-html';
import { generateHeadingId } from '@/lib/blog-utils';
import type { SanitizeHtmlOptions } from '@/lib/sanitize-html-config';
import {
  type ParsedHtmlAttribute,
  parseHtmlTagAttributes,
  scanHtmlTokens,
  serializeHtmlTagAttributes,
  stripHtmlTagsToPlainText,
  upsertHtmlTagAttribute,
} from './html-tag-scanner';

function uniqueHeadingId(baseId: string, usedIds: Set<string>): string {
  const candidateBase = baseId || 'section';
  let candidate = candidateBase;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${candidateBase}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

/**
 * Injects deterministic `id` and `scroll-mt-24` attributes onto sanitized
 * `<h2>`/`<h3>`/`<h4>` tags using quote-aware attribute parsing, then re-runs
 * `sanitizeForSafeHtml` so the returned `SanitizedHtml` is sanitizer-backed.
 */
export function prepareSanitizedBlogHtmlHeadings(
  sanitized: SanitizedHtml,
  options?: Pick<SanitizeHtmlOptions, 'trustedPriorityImageSources'>
): {
  headings: TocItem[];
  html: SanitizedHtml;
} {
  const headings: TocItem[] = [];
  const tokens = scanHtmlTokens(sanitized);
  const usedIds = new Set<string>();
  const claimedExistingIds = new Set<string>();

  for (const token of tokens) {
    if (token.isClosing) continue;
    const id =
      parseHtmlTagAttributes(token.attrSlice)
        .find((attr) => attr.name === 'id')
        ?.value.trim() ?? '';
    if (id && !/\s/.test(id)) usedIds.add(id);
  }

  const parts: string[] = [];
  let cursor = 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (
      !token ||
      token.isClosing ||
      token.isSelfClosing ||
      (token.tagName !== 'h2' &&
        token.tagName !== 'h3' &&
        token.tagName !== 'h4')
    ) {
      continue;
    }

    let depth = 1;
    let closeTokenIndex = -1;
    for (let j = i + 1; j < tokens.length; j += 1) {
      const candidate = tokens[j];
      if (!candidate || candidate.isSelfClosing) {
        continue;
      }
      if (candidate.tagName === token.tagName) {
        depth += candidate.isClosing ? -1 : 1;
        if (depth === 0) {
          closeTokenIndex = j;
          break;
        }
      }
    }

    const closeToken = closeTokenIndex >= 0 ? tokens[closeTokenIndex] : null;
    if (!closeToken) {
      continue;
    }

    const innerHtml = sanitized.slice(token.endIndex, closeToken.startIndex);
    const text = stripHtmlTagsToPlainText(innerHtml);
    if (!text) {
      i = closeTokenIndex;
      continue;
    }

    const level = Number(token.tagName.slice(1));
    let parsedAttrs = parseHtmlTagAttributes(token.attrSlice);
    const existingId =
      parsedAttrs.find((attr) => attr.name === 'id')?.value.trim() ?? '';
    const hasValidExistingId = Boolean(existingId && !/\s/.test(existingId));
    const canClaimExistingId =
      hasValidExistingId && !claimedExistingIds.has(existingId);
    if (canClaimExistingId) claimedExistingIds.add(existingId);
    const resolvedId = canClaimExistingId
      ? existingId
      : uniqueHeadingId(
          hasValidExistingId
            ? existingId
            : generateHeadingId(existingId || text),
          usedIds
        );

    headings.push({ id: resolvedId, level, text });

    parsedAttrs = upsertHtmlTagAttribute(parsedAttrs, 'id', resolvedId);
    const existingClass =
      parsedAttrs.find((attr) => attr.name === 'class')?.value.trim() ?? '';
    const nextClass = /\bscroll-mt-\d+\b/.test(existingClass)
      ? existingClass
      : `${existingClass} scroll-mt-24`.trim();
    parsedAttrs = upsertHtmlTagAttribute(parsedAttrs, 'class', nextClass);

    if (token.startIndex > cursor) {
      parts.push(sanitized.slice(cursor, token.startIndex));
    }
    parts.push(
      `<${token.tagName}${serializeHtmlTagAttributes(parsedAttrs)}>${innerHtml}</${token.tagName}>`
    );
    cursor = closeToken.endIndex;
    i = closeTokenIndex;
  }

  if (parts.length === 0) {
    return { headings, html: sanitized };
  }

  if (cursor < sanitized.length) {
    parts.push(sanitized.slice(cursor));
  }

  return {
    headings,
    html: sanitizeForSafeHtml(parts.join(''), {
      normalizeSeoAnchors: true,
      trustedPriorityImageSources: options?.trustedPriorityImageSources,
    }),
  };
}

interface TopLevelHtmlBlock {
  closeTagStartIndex: number;
  endIndex: number;
  isNonEmptyParagraph: boolean;
  openTagAttrSlice: string;
  openTagEndIndex: number;
  rootTag: string;
  startIndex: number;
}

function collectTopLevelBlocks(markup: string): TopLevelHtmlBlock[] {
  const blocks: TopLevelHtmlBlock[] = [];
  const tokens = scanHtmlTokens(markup);
  let depth = 0;
  let openToken: (typeof tokens)[number] | null = null;

  for (const token of tokens) {
    if (token.isSelfClosing) {
      if (depth === 0) {
        blocks.push({
          closeTagStartIndex: token.endIndex,
          endIndex: token.endIndex,
          isNonEmptyParagraph: false,
          openTagAttrSlice: token.attrSlice,
          openTagEndIndex: token.endIndex,
          rootTag: token.tagName,
          startIndex: token.startIndex,
        });
      }
      continue;
    }

    if (!token.isClosing) {
      if (depth === 0) {
        openToken = token;
      }
      depth += 1;
      continue;
    }

    if (depth > 0) {
      depth -= 1;
      if (depth === 0 && openToken) {
        const slice = markup.slice(openToken.startIndex, token.endIndex);
        const hasInlineImage = scanHtmlTokens(slice).some(
          (inner) => inner.tagName === 'img'
        );
        const isNonEmptyParagraph =
          openToken.tagName === 'p' &&
          (stripHtmlTagsToPlainText(slice).length > 0 || hasInlineImage);
        blocks.push({
          closeTagStartIndex: token.startIndex,
          endIndex: token.endIndex,
          isNonEmptyParagraph,
          openTagAttrSlice: openToken.attrSlice,
          openTagEndIndex: openToken.endIndex,
          rootTag: openToken.tagName,
          startIndex: openToken.startIndex,
        });
        openToken = null;
      }
    }
  }

  return blocks;
}

/**
 * Splits already-sanitized blog HTML into balanced top-level fragments at
 * spaced paragraph boundaries using quote-aware tag scanning, preserving outer
 * wrapper attributes and re-sanitizing every returned chunk.
 */
export function splitSanitizedBlogHtmlForInlineAds(
  sanitized: SanitizedHtml,
  hasAdSlot: boolean,
  options?: Pick<SanitizeHtmlOptions, 'trustedPriorityImageSources'>
): SanitizedHtml[] {
  if (!hasAdSlot || !sanitized) {
    return [sanitized];
  }

  let targetHtml: string = sanitized;
  let blocks = collectTopLevelBlocks(targetHtml);
  let outerDivAttrs: ParsedHtmlAttribute[] | null = null;

  if (blocks.length === 1 && blocks[0]?.rootTag === 'div') {
    const outerBlock = blocks[0];
    const leading = targetHtml.slice(0, outerBlock.startIndex).trim();
    const trailing = targetHtml.slice(outerBlock.endIndex).trim();
    if (!leading && !trailing) {
      const innerHtml = targetHtml.slice(
        outerBlock.openTagEndIndex,
        outerBlock.closeTagStartIndex
      );
      const innerBlocks = collectTopLevelBlocks(innerHtml);
      if (innerBlocks.length >= 5) {
        targetHtml = innerHtml;
        blocks = innerBlocks;
        outerDivAttrs = parseHtmlTagAttributes(outerBlock.openTagAttrSlice);
      }
    }
  }

  const insertAfterIndices = findInArticleAdInsertIndicesFromParagraphMask(
    blocks.map((block) => block.isNonEmptyParagraph),
    hasAdSlot
  );

  if (insertAfterIndices.length === 0) {
    return [sanitized];
  }

  const rawChunks: string[] = [];
  let cursor = 0;
  for (const blockIndex of insertAfterIndices) {
    const splitPoint = blocks[blockIndex]?.endIndex;
    if (splitPoint === undefined || splitPoint <= cursor) {
      continue;
    }
    rawChunks.push(targetHtml.slice(cursor, splitPoint));
    cursor = splitPoint;
  }
  if (cursor < targetHtml.length) {
    rawChunks.push(targetHtml.slice(cursor));
  }

  if (rawChunks.length === 0) {
    return [sanitized];
  }

  return rawChunks.map((rawChunk, chunkIndex) => {
    const wrappedChunk =
      outerDivAttrs && outerDivAttrs.length > 0
        ? `<div${serializeHtmlTagAttributes(
            chunkIndex === 0
              ? outerDivAttrs
              : outerDivAttrs.filter((attr) => attr.name !== 'id')
          )}>${rawChunk}</div>`
        : rawChunk;
    return sanitizeForSafeHtml(wrappedChunk, {
      normalizeSeoAnchors: true,
      trustedPriorityImageSources: options?.trustedPriorityImageSources,
    });
  });
}
