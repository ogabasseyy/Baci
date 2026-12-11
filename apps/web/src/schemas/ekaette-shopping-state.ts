import z from 'zod';
import { shoppingPlanSchema } from '@/schemas/ekaette-shopping-plan';

/** Carries shopping preferences. Prices and stock are always checked again. */
export const shoppingStateSchema = z.strictObject({
  version: z.literal(1),
  targets: z
    .array(
      shoppingPlanSchema.shape.targets.element
        .omit({ optionEvidence: true })
        .extend({
          model:
            shoppingPlanSchema.shape.targets.element.shape.model.toLowerCase(),
          originalBudgetExclusive: z.boolean().optional(),
          unverifiedRequirements: z.literal(true).optional(),
        })
    )
    .max(2),
  budget: shoppingPlanSchema.shape.budget,
  productIds: z.array(z.guid()).max(2).optional(),
});

export type ShoppingState = z.infer<typeof shoppingStateSchema>;
