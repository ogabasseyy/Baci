import { expect, it } from 'vitest';
import { shoppingPlanSchema } from './ekaette-shopping-plan';
import { seasonalShoppingPlanSchema } from './seasonal-shopping-plan';

const base = { intent: 'offer', targets: [], budget: null, priority: null };
const santaLetter = {
  language: 'pcm',
  topic: 'join',
  reply: 'You fit write me.',
};
it('preserves ordinary shopping plans and only extends the seasonal contract', () => {
  expect(seasonalShoppingPlanSchema.parse(base)).toEqual(base);
  const seasonal = { ...base, santaLetter };
  expect(seasonalShoppingPlanSchema.parse(seasonal)).toEqual(seasonal);
  expect(shoppingPlanSchema.safeParse(seasonal).success).toBe(false);
});
it.each([
  { santaLetter: null },
  { santaLetter: { ...santaLetter, reply: '' } },
  { action: 'write_santa_letter' },
  { intent: 'send' },
  { targets: null },
])('keeps the original and nested validation rules %#', (patch) => {
  expect(
    seasonalShoppingPlanSchema.safeParse({ ...base, ...patch }).success
  ).toBe(false);
});
