import { expect, it } from 'vitest';
import { ownedProducts } from './catalogue-operands';

it.each([
  ['How much is an iPhone 13 replacement screen?', 0],
  ['Is the iPhone 13 charging port available?', 0],
  ['How much does the iPhone 13 128GB cost?', 1],
  ['How much is an iPhone 13? My phone died.', 1],
] as const)('requires a complete device operand in %s', (text, count) => {
  expect(ownedProducts(text).spans).toHaveLength(count);
});
