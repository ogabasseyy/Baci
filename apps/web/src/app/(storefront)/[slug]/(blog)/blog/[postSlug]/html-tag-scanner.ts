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

const VALID_ATTR_NAME_REGEX = /^[a-z][a-z0-9:-]*$/i;

export interface HtmlTagToken {
  attrSlice: string;
  endIndex: number;
  isClosing: boolean;
  isSelfClosing: boolean;
  startIndex: number;
  tagName: string;
}

export interface ParsedHtmlAttribute {
  name: string;
  value: string;
}

function decodeNumericCodePoint(rawCodePoint: number): string {
  if (
    !Number.isInteger(rawCodePoint) ||
    rawCodePoint <= 0 ||
    rawCodePoint > 0x10ffff ||
    (rawCodePoint >= 0xd800 && rawCodePoint <= 0xdfff)
  ) {
    return '';
  }
  return String.fromCodePoint(rawCodePoint);
}

export function decodeBasicHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&lsquo;|&rsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;|&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&copy;/gi, '©')
    .replace(/&reg;/gi, '®')
    .replace(/&trade;/gi, '™')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d{1,7});/g, (_match, dec: string) =>
      decodeNumericCodePoint(Number.parseInt(dec, 10))
    )
    .replace(/&#x([0-9a-f]{1,6});/gi, (_match, hex: string) =>
      decodeNumericCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&amp;/gi, '&');
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isTagNameChar(code: number): boolean {
  return isAsciiLetter(code) || (code >= 48 && code <= 57);
}

/**
 * Quote-aware HTML tag scanner that treats `>` inside single- or double-quoted
 * attribute values as attribute text rather than terminating the tag.
 */
export function scanHtmlTokens(markup: string): HtmlTagToken[] {
  const tokens: HtmlTagToken[] = [];
  const length = markup.length;
  let index = 0;

  while (index < length) {
    const openAngle = markup.indexOf('<', index);
    if (openAngle < 0 || openAngle + 1 >= length) {
      break;
    }

    if (markup.startsWith('<!--', openAngle)) {
      const commentEnd = markup.indexOf('-->', openAngle + 4);
      if (commentEnd < 0) {
        break;
      }
      index = commentEnd + 3;
      continue;
    }

    let cursor = openAngle + 1;
    let isClosing = false;
    if (markup.charCodeAt(cursor) === 47) {
      isClosing = true;
      cursor += 1;
    }

    if (cursor >= length || !isAsciiLetter(markup.charCodeAt(cursor))) {
      index = openAngle + 1;
      continue;
    }

    const nameStart = cursor;
    while (cursor < length && isTagNameChar(markup.charCodeAt(cursor))) {
      cursor += 1;
    }
    const tagName = markup.slice(nameStart, cursor).toLowerCase();
    const attrStart = cursor;

    let quote: '"' | "'" | null = null;
    let closeAngle = -1;
    while (cursor < length) {
      const ch = markup[cursor];
      if (quote !== null) {
        if (ch === quote) {
          quote = null;
        }
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        closeAngle = cursor;
        break;
      }
      cursor += 1;
    }

    if (closeAngle < 0) {
      break;
    }

    let rawAttrSlice = markup.slice(attrStart, closeAngle);
    const trimmedAttr = rawAttrSlice.trimEnd();
    const hasTrailingSlash = !isClosing && trimmedAttr.endsWith('/');
    if (hasTrailingSlash) {
      rawAttrSlice = trimmedAttr.slice(0, -1);
    }

    tokens.push({
      attrSlice: rawAttrSlice,
      endIndex: closeAngle + 1,
      isClosing,
      isSelfClosing:
        !isClosing && (VOID_HTML_TAGS.has(tagName) || hasTrailingSlash),
      startIndex: openAngle,
      tagName,
    });

    index = closeAngle + 1;
  }

  return tokens;
}

/**
 * Parses actual tag attributes at the attribute boundary so substrings such as
 * `title="id=x onmouseover=..."` remain inside `title` rather than matching `id`.
 */
export function parseHtmlTagAttributes(
  attrSlice: string
): ParsedHtmlAttribute[] {
  const attrs: ParsedHtmlAttribute[] = [];
  const length = attrSlice.length;
  let cursor = 0;

  while (cursor < length) {
    while (cursor < length && /\s/.test(attrSlice[cursor] ?? '')) {
      cursor += 1;
    }
    if (cursor >= length || attrSlice[cursor] === '/') {
      cursor += 1;
      continue;
    }

    const nameStart = cursor;
    while (cursor < length && !/[\s=/>"'<]/.test(attrSlice[cursor] ?? '')) {
      cursor += 1;
    }
    const rawName = attrSlice.slice(nameStart, cursor).toLowerCase();
    if (!rawName) {
      cursor += 1;
      continue;
    }

    while (cursor < length && /\s/.test(attrSlice[cursor] ?? '')) {
      cursor += 1;
    }

    let value = '';
    if (cursor < length && attrSlice[cursor] === '=') {
      cursor += 1;
      while (cursor < length && /\s/.test(attrSlice[cursor] ?? '')) {
        cursor += 1;
      }
      const quote = attrSlice[cursor];
      if (quote === '"' || quote === "'") {
        cursor += 1;
        const valueStart = cursor;
        while (cursor < length && attrSlice[cursor] !== quote) {
          cursor += 1;
        }
        value = decodeBasicHtmlEntities(attrSlice.slice(valueStart, cursor));
        if (cursor < length && attrSlice[cursor] === quote) {
          cursor += 1;
        }
      } else {
        const valueStart = cursor;
        while (cursor < length && !/[\s>"']/.test(attrSlice[cursor] ?? '')) {
          cursor += 1;
        }
        value = decodeBasicHtmlEntities(attrSlice.slice(valueStart, cursor));
      }
    }

    if (VALID_ATTR_NAME_REGEX.test(rawName)) {
      attrs.push({ name: rawName, value });
    }
  }

  return attrs;
}

export function serializeHtmlTagAttributes(
  attrs: readonly ParsedHtmlAttribute[]
): string {
  if (attrs.length === 0) {
    return '';
  }
  return attrs
    .filter((attr) => VALID_ATTR_NAME_REGEX.test(attr.name))
    .map((attr) => ` ${attr.name}="${escapeHtmlAttribute(attr.value)}"`)
    .join('');
}

export function upsertHtmlTagAttribute(
  attrs: ParsedHtmlAttribute[],
  name: string,
  value: string
): ParsedHtmlAttribute[] {
  const index = attrs.findIndex((attr) => attr.name === name);
  if (index >= 0) {
    const next = [...attrs];
    next[index] = { name, value };
    return next;
  }
  return [...attrs, { name, value }];
}

export function stripHtmlTagsToPlainText(markup: string): string {
  const tokens = scanHtmlTokens(markup);
  if (tokens.length === 0) {
    return decodeBasicHtmlEntities(markup).replace(/\s+/g, ' ').trim();
  }

  const textParts: string[] = [];
  let cursor = 0;
  for (const token of tokens) {
    if (token.startIndex > cursor) {
      textParts.push(markup.slice(cursor, token.startIndex));
    }
    cursor = token.endIndex;
  }
  if (cursor < markup.length) {
    textParts.push(markup.slice(cursor));
  }

  return decodeBasicHtmlEntities(textParts.join(' '))
    .replace(/\s+/g, ' ')
    .trim();
}
