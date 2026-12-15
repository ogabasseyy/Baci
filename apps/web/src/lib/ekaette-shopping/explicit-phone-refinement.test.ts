import { expect, it } from 'vitest';
import { explicitPhoneRefinement } from './explicit-phone-refinement';

it('does not resolve a standalone fallback from part of a longer request', () => {
  expect(
    explicitPhoneRefinement(
      'What about blue 256GB? I need it unlocked.',
      'iphone 15'
    )
  ).toBeUndefined();
  expect(
    explicitPhoneRefinement('What about blue 256GB?', 'iphone 15')?.targets[0]
  ).toMatchObject({ reference: 0, storage: [256], colors: ['blue'] });
});

it('declines advice and ambiguous questions when the planner is unavailable', () => {
  for (const question of [
    'Any red flags?',
    'What about battery life?',
    'What about 256 GB or a different phone?',
  ]) {
    expect(explicitPhoneRefinement(question, 'iphone 15')).toBeUndefined();
  }
});
