import { expect, it } from 'vitest';
import { seasonalActionSchema } from './ekaette-seasonal-action';

it('accepts a bounded letter while keeping the same external action boundary', () => {
  const plan = {
    intent: 'other',
    priority: null,
    budget: null,
    targets: [],
    santaLetter: {
      language: 'en',
      topic: 'wish',
      reply: 'What are you hoping for?',
    },
  };
  expect(seasonalActionSchema.parse(plan)).toMatchObject(plan);
  expect(
    seasonalActionSchema.safeParse({ ...plan, intent: 'recheck' }).success
  ).toBe(false);
});
