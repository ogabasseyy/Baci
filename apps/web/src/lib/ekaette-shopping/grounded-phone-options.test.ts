import { expect, it } from 'vitest';
import { groundedPhoneOptions } from './grounded-phone-options';

function finish(clause: string, quote: string) {
  return groundedPhoneOptions(
    clause,
    {
      model: 'iphone 12',
      storage: [256],
      colors: ['red'],
      conditions: ['used'],
      reference: 0,
      optionEvidence: { colors: quote },
    },
    true,
    true
  ).colors;
}

it.each([
  ['Can I get that exact storage in red?', 'exact storage in red'],
  ['I prefer red as the finish.', 'I prefer red as the finish'],
  ['Same capacity but in red please.', 'in red please'],
])('accepts an attached finish in %s', (clause, quote) => {
  expect(finish(clause, quote)).toEqual(['red']);
});

it.each([
  [
    'Can I get that exact storage for photographing red cars?',
    'photographing red cars',
  ],
  [
    'Can I get that exact storage for shooting in red light?',
    'shooting in red light',
  ],
  [
    'I want to take pictures of red cars.',
    'I want to take pictures of red cars',
  ],
  ['Do you have that exact storage but not in red?', 'storage but not in red'],
  ['I prefer red cars for my photography.', 'I prefer red'],
  [
    'Can I get that exact storage for shooting portraits in red?',
    'portraits in red',
  ],
  ['Can I get that exact storage in blue?', 'exact storage in red'],
])('rejects an unrelated or unsupported red finish in %s', (clause, quote) => {
  expect(finish(clause, quote)).not.toContain('red');
});

it.each([
  ['I prefer ultramarine as the finish.', 'ultramarine'],
  ['Ultramarine would suit me.', 'ultramarine'],
  ['We would like Mystic Bronze as the colour.', 'mystic bronze'],
  ['That same capacity in Ultramarine please.', 'ultramarine'],
])('preserves the complete merchant finish in %s', (clause, color) => {
  expect(
    groundedPhoneOptions(
      clause,
      {
        model: 'iphone 16',
        storage: [],
        conditions: [],
        colors: [color],
        reference: 0,
        optionEvidence: { colors: clause },
      },
      true,
      true
    ).colors
  ).toEqual([color]);
});
it.each([
  ['I prefer ultramarine paint.', 'I prefer ultramarine'],
  [
    'I prefer portraits in ultramarine frames.',
    'I prefer portraits in ultramarine frames',
  ],
  [
    'That same capacity in blue please.',
    'That same capacity in ultramarine please.',
  ],
])('does not infer a merchant finish from %s', (clause, evidence) => {
  expect(
    groundedPhoneOptions(
      clause,
      {
        model: 'iphone 16',
        storage: [],
        conditions: [],
        colors: ['ultramarine'],
        reference: 0,
        optionEvidence: { colors: evidence },
      },
      true,
      true
    ).colors
  ).not.toContain('ultramarine');
});

it.each([
  [
    "I don't want used. I prefer ultramarine as the finish.",
    'I prefer ultramarine as the finish',
    true,
  ],
  [
    'I prefer ultramarine as the finish. Not 128 GB please.',
    'I prefer ultramarine as the finish',
    true,
  ],
  [
    "Can I get that storage in ultramarine? I don't want used.",
    'that storage in ultramarine',
    true,
  ],
  [
    "I don't want used, but I prefer ultramarine as the finish.",
    'I prefer ultramarine as the finish',
    true,
  ],
  [
    'Same capacity but not in ultramarine please.',
    'in ultramarine please',
    false,
  ],
  ['Not ultramarine would suit me.', 'ultramarine would suit me', false],
  ['Same capacity but not in green please.', 'in green please', false],
] as const)('scopes a rejection to the relevant option in %s', (clause, evidence, wanted) => {
  const color = clause.includes('green') ? 'green' : 'ultramarine';
  const actual = groundedPhoneOptions(
    clause,
    {
      model: 'iphone 16',
      storage: [],
      conditions: [],
      colors: [color],
      reference: 0,
      optionEvidence: { colors: evidence },
    },
    true,
    true
  ).colors;
  expect(actual.includes(color)).toBe(wanted);
});
