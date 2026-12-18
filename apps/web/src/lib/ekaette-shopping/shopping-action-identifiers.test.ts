import { expect, it } from 'vitest';
import { identifiers } from './shopping-action-identifiers';

it('validates literal identifiers without choosing how to apply them', () => {
  const evidence = identifiers('Show me the grey iPhone 15 with 1 TB', []);
  expect(evidence.model('iphone 15')).toBe(true);
  expect(evidence.size(1024)).toBe(true);
  expect(evidence.finish('gray')).toBe(true);
  expect(evidence.model('iphone 11')).toBe(false);
  expect(evidence.size(512)).toBe(false);
  expect(evidence.finish('red')).toBe(false);
});
it('separates model numbers and monetary spans from abbreviated capacities', () => {
  for (const [question, size] of [
    ['iPhone 16', 16],
    ['₦128,000', 128],
    ['NGN 128', 128],
    ['USD 128', 128],
    ['128 dollars', 128],
  ] as const)
    expect(identifiers(question, []).size(size), question).toBe(false);
  const evidence = identifiers('iPhone 16 128 vs 256 GB under ₦600k', []);
  expect(evidence.size(16)).toBe(false);
  expect(evidence.size(128)).toBe(true);
  expect(evidence.size(256)).toBe(true);
});
it.each([
  'Show iPhone 15 256-GB',
  'Make them all 256',
  '256 512GB',
  '256/512 GB',
])('recognizes abbreviated capacity in %s', (text) => {
  expect(identifiers(text, []).size(256)).toBe(true);
});
it('keeps explicit uppercase currency qualifiers distinct', () => {
  expect(identifiers('ALL 256', []).size(256)).toBe(false);
});
