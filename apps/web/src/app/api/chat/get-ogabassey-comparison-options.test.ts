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
