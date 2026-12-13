import { expect, it } from 'vitest';
import { shoppingPlanSchema } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { planShoppingExplanation } from './plan-shopping-explanation';

const selected: ShoppingState = {
  version: 1,
  targets: [{ model: 'iphone 15', storage: [128], colors: [], conditions: [] }],
  budget: { amount: 500000, currency: 'NGN', exclusive: true },
};

it.each([
  'recommend',
  'favour',
  'favourite',
  'favorite',
])('uses an explicit buying criterion from a %s explanation request', (verb) => {
  expect(
    planShoppingExplanation(
      `Why did you ${verb} the iPhone 15 for photography?`,
      'Which phone do you recommend?',
      selected
    )
  ).toMatchObject({ priority: 'camera', budget: selected.budget });
});

it('reuses the previous buying criterion for a short why follow-up', () => {
  expect(
    planShoppingExplanation(
      'Why?',
      'Which phone do you recommend for photography?',
      selected
    )
  ).toMatchObject({ priority: 'camera', budget: selected.budget });
});

it.each([
  'Why do you recommend it for photography?',
  'Why would you choose it?',
])('recognizes %s as a request for the earlier rationale', (question) => {
  expect(
    planShoppingExplanation(
      question,
      'Which phone would you recommend for photography?',
      selected
    )
  ).toMatchObject({ priority: 'camera' });
});

it.each([
  'Should I get the iPhone 15 for photography?',
  'Is the iPhone 15 best for photography?',
])('reuses the criterion from direct buying advice in %s', (previous) => {
  expect(
    planShoppingExplanation('Why did you recommend it?', previous, selected)
  ).toMatchObject({ priority: 'camera', budget: selected.budget });
});

it('does not assume a price lookup was a recommendation', () => {
  expect(
    planShoppingExplanation(
      'Why did you recommend it for photography?',
      'How much is the iPhone 15?',
      selected
    )
  ).toBeNull();
});

it('defers a singular reference if two phones are still active', () => {
  expect(
    planShoppingExplanation(
      'Why did you recommend it?',
      'Compare iPhone 15 and Galaxy S24',
      {
        ...selected,
        targets: [
          ...selected.targets,
          { ...selected.targets[0], model: 'galaxy s24' },
        ],
      }
    )
  ).toBeNull();
});

it('defers a comparison with a newly named phone to the planner', () => {
  expect(
    planShoppingExplanation(
      'Why did you recommend iPhone 15 over Galaxy S24?',
      'Which phone do you recommend?',
      selected
    )
  ).toBeNull();
});

it('leaves mixed criteria to the planner even when there was a previous priority', () => {
  expect(
    planShoppingExplanation(
      'Why did you choose iPhone 15 for its camera and display?',
      'Which phone do you recommend for photography?',
      selected
    )
  ).toBeNull();
});

it('leaves a request for unspecified reasoning to the conversational planner', () => {
  expect(
    planShoppingExplanation('Why?', 'Which phone do you recommend?', selected)
  ).toBeNull();
});

it('builds a valid explanation plan after a scoped budget refinement', () => {
  const plan = planShoppingExplanation(
    'Why?',
    'Which phone do you recommend for photography?',
    {
      ...selected,
      budget: null,
      targets: [
        {
          ...selected.targets[0],
          budget: selected.budget,
          originalBudgetExclusive: false,
        },
      ],
    }
  );
  expect(shoppingPlanSchema.parse(plan)).toMatchObject({
    priority: 'camera',
    targets: [{ model: 'iphone 15', reference: 0, budget: selected.budget }],
  });
});
