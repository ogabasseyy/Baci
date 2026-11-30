import { describe, expect, it } from 'vitest';
import { decodeCssEscapes } from './css-escape-decoder';

describe('css-escape-decoder', () => {
  it('decodes CSS hex code points and character escapes', () => {
    expect(decodeCssEscapes('\\75\\72\\6c')).toBe('url');
    expect(decodeCssEscapes('/assets/\\61')).toBe('/assets/a');
    expect(decodeCssEscapes('/assets/\\61\u00a0b')).toBe('/assets/a\u00a0b');
    expect(decodeCssEscapes('\\/assets\\/hero')).toBe('/assets/hero');
  });
});
