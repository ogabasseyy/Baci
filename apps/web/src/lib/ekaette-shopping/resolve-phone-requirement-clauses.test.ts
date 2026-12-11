import { expect, it } from 'vitest';
import { resolvePhoneRequirementClauses } from './resolve-phone-requirement-clauses';

const models = ['iphone 15', 'galaxy s24'];

it('uses the named comparison operand when the other operand is implied', () => {
  const text = 'Compare both and make Galaxy S24 unlocked';
  expect(resolvePhoneRequirementClauses(text, models)).toEqual(['', text]);
});

it('keeps a shared network requirement on both phones', () => {
  const text = 'Compare them and make sure both phones are unlocked';
  expect(resolvePhoneRequirementClauses(text, models)).toEqual([
    expect.stringContaining('both phones are unlocked'),
    expect.stringContaining('both phones are unlocked'),
  ]);
});

it('keeps an individual requirement on its phone alongside a shared condition', () => {
  const text = 'Compare iPhone 15 unlocked and Galaxy S24, both used';
  const [first, second] = resolvePhoneRequirementClauses(text, models);
  expect(first).toContain('unlocked');
  expect(second).not.toContain('unlocked');
  expect([first, second]).toEqual([
    expect.stringContaining('both used'),
    expect.stringContaining('both used'),
  ]);
});

it.each([
  'Keep the first unlocked and the second new',
  'Make the second new and keep the first unlocked',
])('attributes each ordinal requirement to the right phone: %s', (text) => {
  const [first, second] = resolvePhoneRequirementClauses(text, models);
  expect(first).toContain('unlocked');
  expect(first).not.toContain('new');
  expect(second).toContain('new');
  expect(second).not.toContain('unlocked');
});
