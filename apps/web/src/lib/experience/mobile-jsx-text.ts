import { escapeText } from 'entities';

// Wrapper integrity checks regenerate saved source byte for byte. Preserve
// literal nonbreaking spaces while encoding JSX text, never expressions.
export function mobileJsxText(text: string) {
  if (/[{}]/.test(text)) throw Error('INVALID_COPY');
  return text
    .split('\u00a0')
    .map((part) => escapeText(part))
    .join('\u00a0');
}
