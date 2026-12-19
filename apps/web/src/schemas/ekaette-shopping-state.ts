import z from 'zod';
import { shoppingPlanSchema } from '@/schemas/ekaette-shopping-plan';

export const checkpointSchema = z
  .string()
  .regex(
    /^ek1\.[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
  );

/** Carries shopping preferences. Prices and stock are always checked again. */
export const shoppingStateSchema = z.strictObject({
  version: z.literal(1),
  journey: shoppingPlanSchema.shape.journey
    .unwrap()
    .pick({ situation: true })
    .extend({
      creditDeclined: z.boolean(),
      savingsPreferred: z.boolean().optional(),
    })
    .optional(),
  checkpoint: checkpointSchema.optional(),
  // Only catalogue keys cross turns. Prices, availability and product
  // descriptions are always reloaded from this merchant.
  catalogue: z
    .strictObject({
      family: z.enum(['laptops', 'tablets']),
      slots: z
        .array(
          z
            .strictObject({
              productId: z.guid(),
              variantId: z.guid().optional(),
            })
            .nullable()
        )
        .min(1)
        .max(6),
      recommended: z.number().int().min(0).max(5).optional(),
    })
    .optional(),
  displayed: z
    .array(
      z
        .strictObject({
          model: shoppingPlanSchema.shape.targets.element.shape.model,
          productId: z.guid(),
        })
        .nullable()
    )
    .max(6)
    .optional(),
  coaching: shoppingPlanSchema
    .pick({
      unverifiedRequirements: true,
      requirements: true,
      priority: true,
      researchFocus: true,
      buyingGoal: true,
      missingDecisionInput: true,
    })
    .extend({
      pendingExclusive: z.literal(true).optional(),
      pendingProductId: z.guid().optional(),
      pendingLookup: z
        .enum(['price', 'stock', 'recommend', 'compare'])
        .optional(),
      objective: z.enum(['recommend', 'compare', 'discover']).optional(),
      category: z
        .enum(['phones', 'laptops', 'tablets', 'accessories', 'earbuds'])
        .optional(),
      pendingAxes: z
        .array(z.enum(['storage', 'colors', 'conditions']))
        .max(3)
        .optional(),
    })
    .optional(),
  priority: shoppingPlanSchema.shape.priority.optional(),
  suggestion: z
    .strictObject({
      index: z.number().int().min(0).max(1),
      gb: z.number().int().min(16).max(16384),
      condition:
        shoppingPlanSchema.shape.targets.element.shape.conditions.element.optional(),
    })
    .optional(),
  lowerStartingPriceIndex: shoppingPlanSchema.shape.selectionIndex,
  focusedIndex: shoppingPlanSchema.shape.selectionIndex,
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
  selectedSkus: z
    .array(
      z.strictObject({ productId: z.guid(), variantId: z.guid() }).nullable()
    )
    .max(2)
    .optional(),
  // Preserve target order when only one operand is bound to a listing.
  productIds: z.array(z.guid().nullable()).max(2).optional(),
});

export type ShoppingState = z.infer<typeof shoppingStateSchema>;
