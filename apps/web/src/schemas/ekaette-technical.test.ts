import { expect, it } from 'vitest';

it('requires a safe explanation and strips offer fields for technical responses', async () => {
  const { ekaetteTechnicalSchema } = await import('./ekaette-technical');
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
