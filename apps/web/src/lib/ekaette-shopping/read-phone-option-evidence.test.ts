import { expect, it } from 'vitest';
import { readPhoneOptionEvidence } from './read-phone-option-evidence';

const target = {
  model: 'iphone 15',
  storage: [256],
  colors: ['blue'],
  conditions: ['used' as const],
  optionEvidence: {
    storage: '256 GB would suit me',
    colors: 'I prefer blue as the finish',
    conditions: 'I only want a used phone',
  },
};

it('honors model selections supported by shopper phrases scoped to that device', () => {
  expect(
    readPhoneOptionEvidence(
      '256 GB would suit me, and I prefer blue as the finish. I only want a used phone.',
      target
    )
  ).toEqual({ storage: [256], colors: ['blue'], conditions: ['used'] });
});

it('does not create filters from evidence absent from the selected phone clause', () => {
  expect(
    readPhoneOptionEvidence('I prefer 512 GB for the second one.', target)
  ).toEqual({
    storage: [],
    colors: [],
    conditions: [],
  });
});
