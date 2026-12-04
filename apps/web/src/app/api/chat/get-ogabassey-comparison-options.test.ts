import { expect, it } from 'vitest';
import { getOgabasseyComparisonOptions } from './get-ogabassey-comparison-options';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

it('keeps leading and trailing qualifiers in their respective model clauses', () => {
  const prompt =
    'compare used 128GB iPhone 11 with 256GB Galaxy S22 Ultra blue';
  const phones = matchOgabasseyPhoneModels(prompt);
  expect(getOgabasseyComparisonOptions(prompt, phones, 0)).toEqual({
    storage: [128],
    colors: [],
    conditions: ['used'],
  });
  expect(getOgabasseyComparisonOptions(prompt, phones, 1)).toEqual({
    storage: [256],
    colors: ['blue'],
    conditions: [],
  });
});

it.each([
  'and',
  ',',
])('does not mistake “with” for the separator before %s', (separator) => {
  const prompt = `Compare iPhone 11 with 128GB ${separator} iPhone 12 with 256GB`;
  const phones = matchOgabasseyPhoneModels(prompt);
  expect(getOgabasseyComparisonOptions(prompt, phones, 0).storage).toEqual([
    128,
  ]);
  expect(getOgabasseyComparisonOptions(prompt, phones, 1).storage).toEqual([
    256,
  ]);
});

it('does not mistake a color disjunction for the comparison boundary', () => {
  const prompt = 'Compare iPhone 15 in black or white with Galaxy S22 in blue';
  const phones = matchOgabasseyPhoneModels(prompt);
  expect(getOgabasseyComparisonOptions(prompt, phones, 0).colors).toEqual([
    'black',
    'white',
  ]);
  expect(getOgabasseyComparisonOptions(prompt, phones, 1).colors).toEqual([
    'blue',
  ]);
});
