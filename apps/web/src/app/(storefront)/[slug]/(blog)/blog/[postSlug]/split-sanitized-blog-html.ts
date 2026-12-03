import { findInArticleAdInsertIndicesFromParagraphMask } from '@/components/blog/renderer/find-in-article-ad-insert-index';
import type { TocItem } from '@/components/blog/table-of-contents';
import type { SanitizedHtml } from '@/components/ui/sanitized-html';
import { generateHeadingId } from '@/lib/blog-utils';
import { escapeHtmlAttribute } from '@/lib/sanitize';

const VOID_HTML_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const HEADING_BLOCK_REGEX = /<h([234])\b([^>]*)>([\s\S]*?)<\/h\1>/gi;
const ID_ATTR_REGEX = /\bid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const CLASS_ATTR_REGEX = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const SINGLE_OUTER_DIV_REGEX =
  /^\s*<div(?:\s+class="[^"]*")?\s*>([\s\S]*)<\/div>\s*$/i;
const HTML_TOKEN_REGEX = /<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g;

function decodeBasicHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function stripTagsToPlainText(markup: string): string {
  return decodeBasicHtmlEntities(markup.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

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
 * `<h2>`/`<h3>`/`<h4>` tags and returns extracted Table of Contents items so
 * HTML articles render jump-to-section navigation during SSR with zero CLS.
 */
export function prepareSanitizedBlogHtmlHeadings(sanitized: SanitizedHtml): {
  headings: TocItem[];
  html: SanitizedHtml;
} {
  const headings: TocItem[] = [];
  const usedIds = new Set<string>();

  const updated = sanitized.replace(
    HEADING_BLOCK_REGEX,
    (fullMatch, rawLevel: string, rawAttrs: string, innerHtml: string) => {
      const text = stripTagsToPlainText(innerHtml);
      if (!text) {
        return fullMatch;
      }

      const level = Number(rawLevel);
      const existingIdMatch = rawAttrs.match(ID_ATTR_REGEX);
      const existingId = (
        existingIdMatch?.[1] ??
        existingIdMatch?.[2] ??
        existingIdMatch?.[3] ??
        ''
      ).trim();

      const resolvedId = existingId
        ? uniqueHeadingId(existingId, usedIds)
        : uniqueHeadingId(generateHeadingId(text), usedIds);

      headings.push({ id: resolvedId, level, text });

      let nextAttrs = rawAttrs;
      if (existingIdMatch) {
        nextAttrs = nextAttrs.replace(
          ID_ATTR_REGEX,
          `id="${escapeHtmlAttribute(resolvedId)}"`
        );
      } else {
        nextAttrs = `${nextAttrs} id="${escapeHtmlAttribute(resolvedId)}"`;
      }

      const classMatch = nextAttrs.match(CLASS_ATTR_REGEX);
      if (classMatch) {
        const existingClasses = classMatch[1] ?? classMatch[2] ?? '';
        if (!/\bscroll-mt-\d+\b/.test(existingClasses)) {
          nextAttrs = nextAttrs.replace(
            CLASS_ATTR_REGEX,
            `class="${escapeHtmlAttribute(`${existingClasses} scroll-mt-24`.trim())}"`
          );
        }
      } else {
        nextAttrs = `${nextAttrs} class="scroll-mt-24"`;
      }

      return `<h${rawLevel}${nextAttrs}>${innerHtml}</h${rawLevel}>`;
    }
  );

  return {
    headings,
    html: updated as SanitizedHtml,
  };
}

interface TopLevelHtmlBlock {
  endIndex: number;
  isNonEmptyParagraph: boolean;
}

function collectTopLevelBlocks(markup: string): TopLevelHtmlBlock[] {
  const blocks: TopLevelHtmlBlock[] = [];
  let depth = 0;
  let blockStart = -1;
  let blockRootTag = '';

  HTML_TOKEN_REGEX.lastIndex = 0;
  for (
    let match = HTML_TOKEN_REGEX.exec(markup);
    match !== null;
    match = HTML_TOKEN_REGEX.exec(markup)
  ) {
    const token = match[0];
    const rawTagName = match[1];
    if (!rawTagName) {
      continue;
    }

    const tagName = rawTagName.toLowerCase();
    const isClosing = token.startsWith('</');
    const isSelfClosing =
      !isClosing && (VOID_HTML_TAGS.has(tagName) || token.endsWith('/>'));

    if (isSelfClosing) {
      if (depth === 0) {
        blocks.push({
          endIndex: match.index + token.length,
          isNonEmptyParagraph: false,
        });
      }
      continue;
    }

    if (!isClosing) {
      if (depth === 0) {
        blockStart = match.index;
        blockRootTag = tagName;
      }
      depth += 1;
      continue;
    }

    if (depth > 0) {
      depth -= 1;
      if (depth === 0 && blockStart >= 0) {
        const endIndex = match.index + token.length;
        const slice = markup.slice(blockStart, endIndex);
        const isNonEmptyParagraph =
          blockRootTag === 'p' &&
          (stripTagsToPlainText(slice).length > 0 || /<img\b/i.test(slice));
        blocks.push({ endIndex, isNonEmptyParagraph });
        blockStart = -1;
        blockRootTag = '';
      }
    }
  }

  return blocks;
}

/**
 * Splits already-sanitized blog HTML into balanced top-level fragments at
 * spaced paragraph boundaries so `DeferredAdUnit` components can be interleaved
 * between `<SafeHtml sanitizedHtml={chunk} />` blocks without breaking nested
 * tables, lists, figures, or blockquotes.
 */
export function splitSanitizedBlogHtmlForInlineAds(
  sanitized: SanitizedHtml,
  hasAdSlot: boolean
): SanitizedHtml[] {
  if (!hasAdSlot || !sanitized) {
    return [sanitized];
  }

  let targetHtml: string = sanitized;
  let blocks = collectTopLevelBlocks(targetHtml);

  // Imported/WordPress HTML occasionally wraps all top-level blocks in a single
  // outer `<div>...</div>`. Unwrap once when balanced so inline ad slots still split.
  if (blocks.length === 1) {
    const unwrappedMatch = targetHtml.match(SINGLE_OUTER_DIV_REGEX);
    if (unwrappedMatch?.[1]) {
      const innerBlocks = collectTopLevelBlocks(unwrappedMatch[1]);
      if (innerBlocks.length >= 5) {
        targetHtml = unwrappedMatch[1];
        blocks = innerBlocks;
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

  const chunks: SanitizedHtml[] = [];
  let cursor = 0;
  for (const blockIndex of insertAfterIndices) {
    const splitPoint = blocks[blockIndex]?.endIndex;
    if (splitPoint === undefined || splitPoint <= cursor) {
      continue;
    }
    chunks.push(targetHtml.slice(cursor, splitPoint) as SanitizedHtml);
    cursor = splitPoint;
  }

  if (cursor < targetHtml.length) {
    chunks.push(targetHtml.slice(cursor) as SanitizedHtml);
  }

  return chunks.length > 0 ? chunks : [sanitized];
}
