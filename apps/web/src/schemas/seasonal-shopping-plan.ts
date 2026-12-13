import { shoppingPlanSchema } from './ekaette-shopping-plan';
import { santaLetterPlan } from './santa-letter-plan';

export const seasonalShoppingPlanSchema = shoppingPlanSchema.extend({
  santaLetter: santaLetterPlan.optional(),
});
