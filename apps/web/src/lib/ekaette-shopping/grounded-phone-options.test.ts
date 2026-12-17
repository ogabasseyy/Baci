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
