import { expect, it } from 'vitest';
import { getFastCatalogBudgetCues } from './get-fast-catalog-budget-cues';

it.each([
  'Will',
  'Would',
  'Can',
])('includes the coverage verb for %s', (phrase) => {
  const money = ' ₦500,000';
  const text = `${phrase}${money} cover an iPhone 16?`;
  const [cue] = getFastCatalogBudgetCues(text);
  expect(cue).toMatchObject({ phrase, start: 0 });
  expect(text.slice(cue.amountSpan(money.length).end)).toBe(' an iPhone 16?');
});

it('preserves standard budget phrases and avoids an unrelated modal verb', () => {
  const text = 'Can you show a phone under ₦500,000 and in blue?';
  const [cue] = getFastCatalogBudgetCues(text);
  expect(cue.phrase).toBe('under');
  expect(text.slice(cue.amountSpan(' ₦500,000'.length).end)).toBe(
    ' and in blue?'
  );
  expect(
    getFastCatalogBudgetCues('Will the device case cover the screen?')
  ).toEqual([]);
});

it.each([
  'Why did you recommend the iPhone 11 for my budget?',
  'Would that still fit within my budget?',
])('does not read a reference to a previous budget as a new amount: %s', (text) => {
  expect(getFastCatalogBudgetCues(text)).toEqual([]);
});

it('still reads a new amount after a reference to a previous budget', () => {
  const cues = getFastCatalogBudgetCues(
    'It fits within my budget, but my budget is ₦400,000.'
  );
  expect(cues.map(({ phrase }) => phrase)).toEqual(['budget is']);
});

it.each([
  'Why did you recommend that within my budget for photography?',
  'Which would you choose for my budget please?',
])('retains the existing budget across additional wording: %s', (question) => {
  expect(getFastCatalogBudgetCues(question)).toEqual([]);
});
