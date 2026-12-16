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
it('keeps a shopping choice separate from technical superiority', () => {
  expect(
    ekaettePhoneRankingSchema.safeParse({
      preferred: 1,
      choice: 0,
      explanation: 'The extra lens is mostly for distant subjects.',
    }).success
  ).toBe(true);
  for (const explanation of [
    'https://other.example',
    '₦2000',
    '<script>',
    'a'.repeat(550),
  ])
    expect(
      ekaettePhoneRankingSchema.safeParse({
        preferred: 1,
        choice: 0,
        explanation,
      }).success
    ).toBe(false);
});
it('keeps technical reasoning when the provider explicitly omits shopping tiers', () => {
  const explanation =
    'Hand motion and subject motion require different techniques.';
  const parsed = ekaettePhoneRankingSchema.parse({
    preferred: null,
    choice: null,
    tiers: null,
    explanation,
  });
  expect(parsed.explanation).toBe(explanation);
  expect(parsed.tiers).toBeUndefined();
});

it('requires a safe explanation and strips offer fields for technical responses', async () => {
  const { ekaetteTechnicalSchema } = await import('./ekaette-phone-ranking');
  const explanation = 'A shorter exposure can reduce blur.';
  expect(
    ekaetteTechnicalSchema.parse({
      preferred: null,
      explanation,
      choice: 1,
      tiers: [],
    })
  ).toEqual({ preferred: null, explanation });
  expect(ekaetteTechnicalSchema.safeParse({ preferred: 1 }).success).toBe(
    false
  );
  expect(
    ekaetteTechnicalSchema.safeParse({
      preferred: 1,
      explanation: 'https://unverified.invalid',
    }).success
  ).toBe(false);
});
