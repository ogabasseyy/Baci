import { stripUnsafeUriPrefix } from './sanitize-html-uri';

const ALLOWED_ATTRIBUTES = new Set([
  'class',
  'style',
  'href',
  'src',
  'alt',
  'title',
  'xlink:href',
  'formaction',
]);

export function isWhitespace(char: string | undefined): boolean {
  return (
    char === ' ' ||
    char === '\n' ||
    char === '\r' ||
    char === '\t' ||
    char === '\f'
  );
}

export function isTagNameChar(char: string | undefined): boolean {
  if (!char) return false;
  const code = char.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    char === '-'
  );
}

export function findTagEnd(input: string, start: number): number {
  let quote: '"' | "'" | null = null;
  let cursor = start;
  while (cursor < input.length) {
    const char = input[cursor];
    if (quote) {
      if (char === quote) quote = null;
      cursor++;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      cursor++;
      continue;
    }

    if (char === '>') return cursor + 1;
    cursor++;
  }

  return input.length;
}

export function sanitizeSafeTag(rawTag: string): string {
  if (
    rawTag.length < 3 ||
    rawTag[0] !== '<' ||
    rawTag[rawTag.length - 1] !== '>'
  ) {
    return rawTag;
  }

  const lowerTag = rawTag.toLowerCase();
  let cursor = 1;
  while (isWhitespace(lowerTag[cursor])) cursor++;

  let isClosing = false;
  if (lowerTag[cursor] === '/') {
    isClosing = true;
    cursor++;
    while (isWhitespace(lowerTag[cursor])) cursor++;
  }

  const nameStart = cursor;
  while (isTagNameChar(lowerTag[cursor])) cursor++;
  if (cursor === nameStart) return rawTag;

  const name = lowerTag.slice(nameStart, cursor);
  if (isClosing) return `</${name}>`;

  const sanitizedAttributes: string[] = [];
  while (cursor < rawTag.length - 1) {
    while (cursor < rawTag.length - 1 && isWhitespace(lowerTag[cursor]))
      cursor++;
    if (cursor >= rawTag.length - 1) break;

    if (
      rawTag[cursor] === '/' ||
      rawTag[cursor] === '>' ||
      rawTag[cursor] === '<'
    ) {
      break;
    }

    const attrNameStart = cursor;
    while (
      cursor < rawTag.length - 1 &&
      !isWhitespace(lowerTag[cursor]) &&
      rawTag[cursor] !== '=' &&
      rawTag[cursor] !== '/' &&
      rawTag[cursor] !== '>' &&
      rawTag[cursor] !== '<'
    ) {
      cursor++;
    }
    if (cursor === attrNameStart) {
      cursor++;
      continue;
    }

    const attrName = rawTag.slice(attrNameStart, cursor);
    const lowerAttrName = attrName.toLowerCase();

    while (cursor < rawTag.length - 1 && isWhitespace(lowerTag[cursor]))
      cursor++;

    let hasValue = false;
    let quote: '"' | "'" | '' = '';
    let value = '';

    if (rawTag[cursor] === '=') {
      hasValue = true;
      cursor++;
      while (cursor < rawTag.length - 1 && isWhitespace(lowerTag[cursor]))
        cursor++;

      const maybeQuote = rawTag[cursor];
      if (maybeQuote === '"' || maybeQuote === "'") {
        quote = maybeQuote;
        cursor++;
        const valueStart = cursor;
        while (cursor < rawTag.length - 1 && rawTag[cursor] !== quote) cursor++;
        value = rawTag.slice(valueStart, cursor);
        if (rawTag[cursor] === quote) cursor++;
      } else {
        const valueStart = cursor;
        while (
          cursor < rawTag.length - 1 &&
          !isWhitespace(lowerTag[cursor]) &&
          rawTag[cursor] !== '>'
        ) {
          cursor++;
        }
        value = rawTag.slice(valueStart, cursor);
      }
    }

    // Known limitation: this text-level sanitizer does not decode HTML entities,
    // so entity-encoded attribute names/values may bypass these checks.
    // A full fix requires entity decoding or a DOM-based parser.
    if (!ALLOWED_ATTRIBUTES.has(lowerAttrName)) continue;

    let sanitizedValue = value;
    if (
      lowerAttrName === 'href' ||
      lowerAttrName === 'src' ||
      lowerAttrName === 'xlink:href' ||
      lowerAttrName === 'formaction'
    ) {
      sanitizedValue = stripUnsafeUriPrefix(value);
    }

    if (!hasValue) {
      sanitizedAttributes.push(attrName);
      continue;
    }

    if (quote) {
      sanitizedAttributes.push(`${attrName}=${quote}${sanitizedValue}${quote}`);
      continue;
    }

    sanitizedAttributes.push(`${attrName}=${sanitizedValue}`);
  }

  const isSelfClosing = rawTag.slice(0, -1).trimEnd().endsWith('/');
  const attrs =
    sanitizedAttributes.length > 0 ? ` ${sanitizedAttributes.join(' ')}` : '';

  return isSelfClosing ? `<${name}${attrs}/>` : `<${name}${attrs}>`;
}
