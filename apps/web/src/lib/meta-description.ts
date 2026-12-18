import { stripHtmlTags } from './sanitize-core';
import { stripVolatileProductPriceSentences } from './storefront-product-description';

const ELLIPSIS = '...';
const ELLIPSIS_LENGTH = ELLIPSIS.length;
const DEFAULT_MAX_LENGTH = 160;
const DEFAULT_MIN_LENGTH = 0;

const DANGLING_CONNECTORS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'but',
  'by',
  'for',
  'from',
  'in',
  'into',
  'nor',
  'of',
  'on',
  'onto',
  'or',
  'the',
  'to',
  'with',
]);

function validateMaxLength(value: number): number {
  if (
    typeof value !== 'number' ||
    Number.isNaN(value) ||
    value <= ELLIPSIS_LENGTH
  ) {
    return DEFAULT_MAX_LENGTH;
  }
  return value;
}

function normalizePlainText(value: string): string {
  return stripHtmlTags(value).replace(/\s+/g, ' ').trim();
}

function truncateAtCodePointBoundary(value: string, maxLength: number): string {
  const truncated = value.substring(0, maxLength);
  const lastCodeUnit = truncated.charCodeAt(truncated.length - 1);

  return lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff
    ? truncated.substring(0, truncated.length - 1)
    : truncated;
}

function findSentenceEndInRange(
  value: string,
  minLength: number,
  maxLength: number
): number {
  let bestEnd = -1;
  for (let i = Math.max(0, minLength - 1); i < maxLength; i += 1) {
    const char = value[i];
    if (char !== '.' && char !== '!' && char !== '?') {
      continue;
    }
    if (char === '.' && value[i - 1] === '.') {
      continue;
    }
    const nextChar = value[i + 1];
    if (nextChar !== undefined && !/\s/.test(nextChar)) {
      continue;
    }
    const endIndex = i + 1;
    if (endIndex >= minLength && endIndex <= maxLength) {
      bestEnd = endIndex;
    }
  }
  return bestEnd;
}

function findClauseEndInRange(
  value: string,
  minLength: number,
  maxPrefixLength: number
): string | null {
  let bestClause: string | null = null;
  for (let i = Math.max(0, minLength); i <= maxPrefixLength; i += 1) {
    const char = value[i];
    const nextChar = value[i + 1];
    const isClausePunctuation =
      (char === ',' ||
        char === ';' ||
        char === ':' ||
        char === '—' ||
        char === '–') &&
      (nextChar === undefined || /\s/.test(nextChar));
    const isSpacedHyphen =
      char === '-' &&
      i > 0 &&
      /\s/.test(value[i - 1]) &&
      nextChar !== undefined &&
      /\s/.test(nextChar);

    if (!isClausePunctuation && !isSpacedHyphen) {
      continue;
    }

    const candidate = value
      .slice(0, i)
      .replace(/[,;:\-–—\s]+$/, '')
      .trim();
    if (candidate.length >= minLength && candidate.length <= maxPrefixLength) {
      bestClause = candidate;
    }
  }

  return bestClause;
}

function stripTrailingConnectors(value: string, minLength: number): string {
  let result = value.replace(/[,;:\-–—\s]+$/, '').trim();
  for (let pass = 0; pass < 2; pass += 1) {
    const lastSpace = result.lastIndexOf(' ');
    if (lastSpace <= 0) {
      break;
    }
    const lastWord = result.slice(lastSpace + 1).toLowerCase();
    const withoutLast = result
      .slice(0, lastSpace)
      .replace(/[,;:\-–—\s]+$/, '')
      .trim();
    if (DANGLING_CONNECTORS.has(lastWord) && withoutLast.length >= minLength) {
      result = withoutLast;
    } else {
      break;
    }
  }
  return result;
}

function truncateCleanly(
  value: string,
  maxLength: number,
  minLength: number
): string {
  const preferredMinLength = Math.max(minLength, Math.floor(maxLength * 0.75));
  const wordBoundaryMinLength = Math.max(
    minLength,
    Math.floor(maxLength * 0.5)
  );
  const maxPrefixLength = maxLength - ELLIPSIS_LENGTH;

  // 1. Prefer ending on a complete sentence inside [preferredMinLength, maxLength].
  const sentenceEnd = findSentenceEndInRange(
    value,
    preferredMinLength,
    maxLength
  );
  if (sentenceEnd !== -1) {
    return value.slice(0, sentenceEnd).trim();
  }

  // 2. Next, prefer ending on a clean clause boundary inside [preferredMinLength, maxPrefixLength].
  const clausePrefix = findClauseEndInRange(
    value,
    preferredMinLength,
    maxPrefixLength
  );
  if (clausePrefix) {
    return `${clausePrefix}${ELLIPSIS}`;
  }

  // 3. Otherwise, trim on a clean word boundary without cutting mid-word.
  const safePrefix = truncateAtCodePointBoundary(value, maxPrefixLength);
  const nextChar = value.charAt(safePrefix.length);
  const isAtWordBoundary = nextChar === '' || /\s/.test(nextChar);
  let wordBase = safePrefix;

  if (!isAtWordBoundary) {
    const lastSpace = safePrefix.lastIndexOf(' ');
    if (lastSpace > 0) {
      wordBase = safePrefix.slice(0, lastSpace);
    } else {
      return `${safePrefix}${ELLIPSIS}`;
    }
  }

  const cleanedWordBase = stripTrailingConnectors(
    wordBase,
    wordBoundaryMinLength
  );
  if (cleanedWordBase.length >= wordBoundaryMinLength) {
    return /[.!?]$/.test(cleanedWordBase)
      ? cleanedWordBase
      : `${cleanedWordBase}${ELLIPSIS}`;
  }

  return `${safePrefix}${ELLIPSIS}`;
}

/**
 * Generates a meta description from product description if not provided.
 */
export function generateMetaDescription(
  description: string,
  maxLength: number = DEFAULT_MAX_LENGTH,
  options?: {
    minLength?: number;
    fallback?: string;
  }
): string {
  const validMaxLength = validateMaxLength(maxLength);
  const minLength = Math.max(DEFAULT_MIN_LENGTH, options?.minLength ?? 0);

  const fallbackPlainText = options?.fallback
    ? stripVolatileProductPriceSentences(normalizePlainText(options.fallback))
    : '';

  // Strip HTML tags using iterative sanitization to prevent incomplete removal
  // of nested patterns like <scr<script>ipt>
  const plainText = stripVolatileProductPriceSentences(
    normalizePlainText(description)
  );

  const baseDescription = plainText || fallbackPlainText;
  if (!baseDescription) {
    return '';
  }

  let candidateDescription = baseDescription;

  if (
    minLength > 0 &&
    candidateDescription.length < minLength &&
    fallbackPlainText
  ) {
    if (candidateDescription !== fallbackPlainText) {
      const normalizedBase = /[.!?]$/.test(candidateDescription)
        ? candidateDescription
        : `${candidateDescription}.`;
      const mergedDescription = `${normalizedBase} ${fallbackPlainText}`.trim();
      candidateDescription =
        mergedDescription.length > candidateDescription.length
          ? mergedDescription
          : candidateDescription;
    }
  }

  if (candidateDescription.length <= validMaxLength) {
    return candidateDescription;
  }

  return truncateCleanly(candidateDescription, validMaxLength, minLength);
}
