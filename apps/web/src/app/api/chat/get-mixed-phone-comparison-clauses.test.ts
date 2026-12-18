import { expect, it } from 'vitest';
import { getMixedPhoneComparisonClauses } from './get-mixed-phone-comparison-clauses';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

it.each([
  'Compare them: make the first one 256GB and Galaxy S24 black',
  'Compare them: make Galaxy S24 black and the first one 256GB',
])('returns clauses in displayed-phone order for %s', (text) => {
  const [named] = matchOgabasseyPhoneModels(text);
  const clauses = getMixedPhoneComparisonClauses(text, named, [
    'iphone 15',
    'galaxy s24',
  ]);
  expect(clauses?.[0]).toContain('256GB');
  expect(clauses?.[0]).not.toContain('black');
  expect(clauses?.[1]).toContain('black');
  expect(clauses?.[1]).not.toContain('256GB');
});

it('ignores first when it is an instruction rather than a phone reference', () => {
  const text = 'First show the Galaxy S24 in black';
  const [named] = matchOgabasseyPhoneModels(text);
  expect(
    getMixedPhoneComparisonClauses(text, named, ['iphone 15', 'galaxy s24'])
  ).toBeUndefined();
});
