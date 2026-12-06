import { expect, it } from 'vitest';
import { ekaettePhoneRankingSchema } from './ekaette-phone-ranking';

it.each([
  0,
  1,
  null,
])('accepts an eligible comparison outcome %s', (preferred) => {
  expect(ekaettePhoneRankingSchema.parse({ preferred })).toEqual({ preferred });
});

it.each([
  { preferred: -1 },
  { preferred: 2 },
  { preferred: '1' },
  {},
])('rejects invalid comparison outcomes %j', (ranking) => {
  expect(ekaettePhoneRankingSchema.safeParse(ranking).success).toBe(false);
});
