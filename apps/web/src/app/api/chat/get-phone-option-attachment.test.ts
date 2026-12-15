import { expect, it } from 'vitest';
import { getPhoneOptionAttachment } from './get-phone-option-attachment';

it.each([
  ['Show me a 256 GB iPhone 15.', true],
  ['Show me an iPhone 15 that has 256 GB.', true],
  ['I can buy the iPhone 15 if it has 256 GB.', true],
  ['Can I get the second one with 256 GB?', true],
  ['Can I get the second one with 256 GB for under ₦600,000?', true],
  ['Can I get the second one with 256 GB for my old phone?', false],
  ['256 GB please.', true],
  ['I want 256 GB.', true],
  ['We need 256 GB.', true],
  ['My old phone had 256 GB. Is the iPhone 15 available?', false],
  ['Could the iPhone 15 replace my old 256 GB phone?', false],
])('identifies an attached option in %s', (text, expected) => {
  const value = '256 GB';
  const start = text.indexOf(value);
  const attached = getPhoneOptionAttachment(text, (clause) =>
    clause.replaceAll(value, ' ')
  );
  expect(attached(start, start + value.length)).toBe(expected);
});
