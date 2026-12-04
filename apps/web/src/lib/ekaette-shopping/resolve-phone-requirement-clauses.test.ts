import { expect, it } from 'vitest';
import { resolvePhoneRequirementClauses } from './resolve-phone-requirement-clauses';

const models = ['iphone 15', 'galaxy s24'];

it('uses the named comparison operand when the other operand is implied', () => {
  const text = 'Compare both and make Galaxy S24 unlocked';
  expect(resolvePhoneRequirementClauses(text, models)).toEqual(['', text]);
});

it('keeps a shared network requirement on both phones', () => {
  const text = 'Compare them and make sure both phones are unlocked';
  expect(resolvePhoneRequirementClauses(text, models)).toEqual([text, text]);
});
