import z from 'zod';
import { shoppingPlanSchema } from '@/schemas/ekaette-shopping-plan';

/** Carries shopping preferences. Prices and stock are always checked again. */
export const shoppingStateSchema = z.strictObject({
  version: z.literal(1),
  targets: shoppingPlanSchema.shape.targets,
  budget: shoppingPlanSchema.shape.budget,
  productIds: z.array(z.guid()).max(2).optional(),
});

export type ShoppingState = z.infer<typeof shoppingStateSchema>;
