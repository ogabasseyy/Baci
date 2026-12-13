import { expect, it } from '@jest/globals';
import { findTagEnd, sanitizeSafeTag } from './sanitize-html-tags';

it('finds the text after a tag while skipping brackets in quoted attributes', () => {
  const input = '<span title="5 > 3">Text';
  expect(input.slice(findTagEnd(input, 0))).toBe('Text');
  const incomplete = '<span title="5 > 3"';
  expect(findTagEnd(incomplete, 0)).toBe(incomplete.length);
});

it('normalizes tags, preserves allowlisted attributes and drops unknown attributes', () => {
  expect(sanitizeSafeTag('<A title="Guide" unknown="value">')).toBe(
    '<a title="Guide">'
  );
  expect(sanitizeSafeTag('</ A  >')).toBe('</a>');
  expect(sanitizeSafeTag('plain text')).toBe('plain text');
});
