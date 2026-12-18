import { expect, it } from 'vitest';
import { formatEkaetteReplyText } from './format-ekaette-reply-text';

it('removes em dashes without breaking links, ranges, or paragraphs', () => {
  expect(
    formatEkaetteReplyText(
      'iPhone 11 — ₦240,000–₦300,000\n\n[Source](https://example.com/phone—details)'
    )
  ).toBe(
    'iPhone 11 - ₦240,000–₦300,000\n\n[Source](https://example.com/phone%E2%80%94details)'
  );
});
