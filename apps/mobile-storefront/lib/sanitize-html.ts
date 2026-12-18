import {
  findTagEnd,
  isTagNameChar,
  isWhitespace,
  sanitizeSafeTag,
} from './sanitize-html-tags';

const DANGEROUS_BLOCK_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'form',
]);
const DANGEROUS_SINGLE_TAGS = new Set(['embed', 'input']);
const DANGEROUS_TAGS = new Set([
  ...DANGEROUS_BLOCK_TAGS,
  ...DANGEROUS_SINGLE_TAGS,
]);
const MAX_SANITIZE_PASSES = 12;

function parseDangerousTagAt(
  input: string,
  start: number
): {
  isClosing: boolean;
  name: string;
  tagEnd: number;
} | null {
  if (input[start] !== '<') return null;

  let cursor = start + 1;
  while (isWhitespace(input[cursor])) cursor++;

  let isClosing = false;
  if (input[cursor] === '/') {
    isClosing = true;
    cursor++;
    while (isWhitespace(input[cursor])) cursor++;
  }

  const nameStart = cursor;
  while (isTagNameChar(input[cursor])) cursor++;
  if (cursor === nameStart) return null;

  const name = input.slice(nameStart, cursor);
  if (!DANGEROUS_TAGS.has(name)) return null;

  return { isClosing, name, tagEnd: findTagEnd(input, cursor) };
}

function findClosingDangerousTagEnd(
  input: string,
  tagName: string,
  searchStart: number
): number {
  let cursor = searchStart;
  while (cursor < input.length) {
    const open = input.indexOf('<', cursor);
    if (open === -1) return searchStart;

    let nameStart = open + 1;
    while (isWhitespace(input[nameStart])) nameStart++;
    if (input[nameStart] !== '/') {
      cursor = open + 1;
      continue;
    }

    nameStart++;
    while (isWhitespace(input[nameStart])) nameStart++;
    if (!input.startsWith(tagName, nameStart)) {
      cursor = open + 1;
      continue;
    }

    const afterName = nameStart + tagName.length;
    if (isTagNameChar(input[afterName])) {
      cursor = open + 1;
      continue;
    }

    return findTagEnd(input, afterName);
  }

  return searchStart;
}

function sanitizeTags(input: string): string {
  const lower = input.toLowerCase();
  const out: string[] = [];
  let cursor = 0;

  while (cursor < input.length) {
    if (input[cursor] !== '<') {
      out.push(input[cursor]);
      cursor++;
      continue;
    }

    const dangerous = parseDangerousTagAt(lower, cursor);
    if (dangerous) {
      if (dangerous.isClosing || DANGEROUS_SINGLE_TAGS.has(dangerous.name)) {
        cursor = dangerous.tagEnd;
        continue;
      }

      cursor = findClosingDangerousTagEnd(
        lower,
        dangerous.name,
        dangerous.tagEnd
      );
      continue;
    }

    const tagEnd = findTagEnd(input, cursor + 1);
    const rawTag = input.slice(cursor, tagEnd);
    if (rawTag.length === 1) {
      out.push('<');
      cursor++;
      continue;
    }

    out.push(sanitizeSafeTag(rawTag));
    cursor = tagEnd;
  }

  return out.join('');
}

export function sanitizeHtml(html: string): string {
  if (!html) return '';

  // Iterate until stable so nested-tag reconstruction cannot reintroduce dangerous tags.
  let result = html;
  let previous = '';
  let passes = 0;
  const maxPasses = MAX_SANITIZE_PASSES;
  while (result !== previous && passes < maxPasses) {
    previous = result;
    result = sanitizeTags(result);
    passes++;
  }

  return result;
}
