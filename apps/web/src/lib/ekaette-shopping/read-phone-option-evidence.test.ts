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

it('requires a current preference instead of an incidental value from the same turn', () => {
  expect(
    readPhoneOptionEvidence(
      'My old phone had 64 GB. I work with blue screens on open box packaging. Is the iPhone 15 available?',
      {
        ...target,
        storage: [64],
        conditions: ['open_box'],
        optionEvidence: {
          storage: 'My old phone had 64 GB',
          colors: 'blue screens',
          conditions: 'I work with blue screens on open box packaging',
        },
      }
    )
  ).toEqual({ storage: [], colors: [], conditions: [] });
});

it('checks only the requested options inside a referenced subject', () => {
  const request = 'What about blue 256 GB? My other phone was used.';
  expect(readPhoneOptionEvidence(request, target, true)).toEqual({
    storage: [256],
    colors: ['blue'],
    conditions: [],
  });
  expect(readPhoneOptionEvidence(request, target, false)).toEqual({
    storage: [],
    colors: [],
    conditions: [],
  });
});

it('accepts capacity-first and finish-first alternatives equally', () => {
  expect(
    readPhoneOptionEvidence('What about 256 GB in blue?', target, true)
  ).toEqual({ storage: [256], colors: ['blue'], conditions: [] });
});

it('combines options from the direct subject with independent evidence for other preferences', () => {
  const ask = 'What about blue? I prefer 256 GB. I only want a used phone.';
  expect(
    readPhoneOptionEvidence(
      ask,
      {
        ...target,
        optionEvidence: {
          storage: 'I prefer 256 GB',
          conditions: 'I only want a used phone',
        },
      },
      true
    )
  ).toEqual({ storage: [256], colors: ['blue'], conditions: ['used'] });
  expect(
    readPhoneOptionEvidence(
      'What about 256GB? I prefer blue as the finish.',
      target,
      true
    )
  ).toEqual({ storage: [256], colors: ['blue'], conditions: [] });
});

it.each([
  [
    'I prefer ultramarine as the finish or mystic bronze as the colour.',
    ['ultramarine', 'mystic bronze'],
  ],
  [
    'I prefer ultramarine as the finish or mystic bronze.',
    ['ultramarine', 'mystic bronze'],
  ],
  [
    'I prefer ultramarine as the finish, 256 GB of storage, or mystic bronze as the colour.',
    ['ultramarine', 'mystic bronze'],
  ],
  ['I prefer ultramarine as the finish, not mystic bronze.', ['ultramarine']],
  [
    'I prefer ultramarine as the finish for photographing mystic bronze sculptures.',
    ['ultramarine'],
  ],
  [
    'I prefer ultramarine as the finish or I prefer mystic bronze as the colour.',
    ['ultramarine', 'mystic bronze'],
  ],
] as [
  string,
  string[],
][])('verifies each labelled option group independently in %s', (text, expected) => {
  expect(
    readPhoneOptionEvidence(
      text,
      {
        ...target,
        colors: ['ultramarine', 'mystic bronze'],
        optionEvidence: { colors: text },
      },
      true,
      true
    ).colors
  ).toEqual(expected);
});

it.each([
  'I prefer blue instead.',
  'I prefer blue if available. How much?',
])('keeps a qualified preference in %s', (text) => {
  expect(
    readPhoneOptionEvidence(
      text,
      { ...target, optionEvidence: { colors: 'I prefer blue' } },
      true,
      true
    ).colors
  ).toEqual(['blue']);
});
it.each([
  "I don't want the one you recommended in blue.",
  'the one you recommended in blue',
])('rejects a negated recommendation with quote %s', (colors) => {
  expect(
    readPhoneOptionEvidence(
      "I don't want the one you recommended in blue.",
      { ...target, optionEvidence: { colors } },
      true,
      true
    ).colors
  ).toEqual([]);
});

it('separates a cited finish from a subsequent question', () => {
  expect(
    readPhoneOptionEvidence(
      'I prefer blue, how much is it?',
      { ...target, optionEvidence: { colors: 'I prefer blue' } },
      true,
      true
    ).colors
  ).toEqual(['blue']);
});
it.each([
  'My old phone came in blue.',
  'My case is available in blue.',
])('does not treat an incidental finish as a suggestion refinement in %s', (text) => {
  expect(
    readPhoneOptionEvidence(
      text,
      { ...target, optionEvidence: { colors: text } },
      true,
      true
    ).colors
  ).toEqual([]);
});
