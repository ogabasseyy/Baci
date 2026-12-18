import { expect, it } from 'vitest';
import { mobileJsxText } from './mobile-jsx-text';

it('encodes text and preserves the bytes of previously generated nonbreaking spaces', () => {
  expect(mobileJsxText("O'Neil & Tea\u00a0&copy;")).toBe(
    "O'Neil &amp; Tea\u00a0&amp;copy;"
  );
  expect(mobileJsxText('<b>')).toBe('&lt;b&gt;');
  expect(() => mobileJsxText('{expr}')).toThrow();
});
