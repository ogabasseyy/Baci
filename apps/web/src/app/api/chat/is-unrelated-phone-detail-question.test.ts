import { expect, it } from 'vitest';
import { isUnrelatedPhoneDetailQuestion } from './is-unrelated-phone-detail-question';

it.each([
  ['Is the blue shirt available?', true],
  ['Is it available?', false],
  ['Do you have that in stock?', false],
  ['Do you have that projector in stock?', true],
  ['Do you have that in any color?', false],
  ['Do you have that in any storage?', false],
  ['Do you have that in any condition?', false],
  ['Do you have blue?', false],
  ['How much is rent?', true],
  ['How much does food cost?', true],
  ['How much is this apartment?', true],
  ['How much is that one?', false],
  ['Price of a visa?', true],
  ['How much?', false],
  ['How much is it?', false],
  ['How much is the 128GB one?', false],
  ['Price for the used phone?', false],
  ['How much is the first one?', false],
  ['Show me OnePlus 13', true],
  ['Find me Sony Xperia 1', true],
  ['Show me the second one', false],
  ['Show me black or blue', false],
  ['Show me 128GB', false],
  ['Show me more options', false],
  ['Show me photos', false],
  ['Oppo A58 price', true],
  ['Oppo A58 availability please', true],
  ['128GB price?', false],
  ['Current price?', false],
  ['The price?', false],
  ['Its price?', false],
  ['Your current price?', false],
])('detects an unrelated detail question in %s', (text, expected) => {
  expect(isUnrelatedPhoneDetailQuestion(text)).toBe(expected);
});
