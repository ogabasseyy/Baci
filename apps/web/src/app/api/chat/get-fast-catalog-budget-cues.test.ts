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
