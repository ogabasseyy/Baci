import { expect, it } from 'vitest';
import { getFastCatalogBudgetCues } from './get-fast-catalog-budget-cues';

it.each([
  'Will',
  'Would',
  'Can',
])('includes the coverage verb for %s', (phrase) => {
  const money = ' ₦500,000';
  const text = `${phrase}${money} cover an iPhone 16?`;
  const {
    cues: [cue],
  } = getFastCatalogBudgetCues(text);
  expect(cue).toMatchObject({ phrase, start: 0 });
  expect(text.slice(cue.amountSpan(money.length).end)).toBe(' an iPhone 16?');
});

it('preserves standard budget phrases and avoids an unrelated modal verb', () => {
  const text = 'Can you show a phone under ₦500,000 and in blue?';
  const {
    cues: [cue],
  } = getFastCatalogBudgetCues(text);
  expect(cue.phrase).toBe('under');
  expect(text.slice(cue.amountSpan(' ₦500,000'.length).end)).toBe(
    ' and in blue?'
  );
  expect(
    getFastCatalogBudgetCues('Will the device case cover the screen?').cues
  ).toEqual([]);
});

it.each([
  'Why did you recommend the iPhone 11 for my budget?',
  'Would that still fit within my budget?',
])('does not read a reference to a previous budget as a new amount: %s', (text) => {
  expect(getFastCatalogBudgetCues(text)).toMatchObject({
    cues: [],
    referenceSpans: [{ start: expect.any(Number), end: expect.any(Number) }],
  });
});

it('still reads a new amount after a reference to a previous budget', () => {
  const { cues } = getFastCatalogBudgetCues(
    'It fits within my budget, but my budget is ₦400,000.'
  );
  expect(cues.map(({ phrase }) => phrase)).toEqual(['budget is']);
});

it.each([
  'Why did you recommend that within my budget for photography?',
  'Which would you choose for my budget please?',
  'Which fits within my budget limit?',
  'Which fits under my budget ceiling and has a good camera?',
  'Which fits under my budget cap and 128GB is in stock?',
  'Show me a phone within my budget 128GB',
  'Show me a phone with my budget, 256 GB',
  'Show me a phone within my budget 5000 mAh',
  'Show me phones within my budget Pixel 8',
  'Show me phones within my budget S24',
  'Show me phones within my budget, S24',
  'Show laptops within my budget 14-inch',
  'Show laptops within my budget 14 inch',
  'Show laptops within my budget 14”',
])('retains the existing budget across additional wording: %s', (question) => {
  expect(getFastCatalogBudgetCues(question)).toMatchObject({
    cues: [],
    referenceSpans: [{ start: expect.any(Number), end: expect.any(Number) }],
  });
});

it('reads a new budget limit after a reference to a prior budget ceiling', () => {
  const text =
    'It fit under my budget ceiling, but my budget limit is ₦400,000.';
  const {
    cues: [cue],
  } = getFastCatalogBudgetCues(text);
  expect(cue.phrase).toBe('budget limit is');
  expect(text.slice(cue.amountSpan(' ₦400,000'.length).end)).toBe('.');
});
