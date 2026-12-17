import z from 'zod';
import { shoppingPlanSchema } from '@/schemas/ekaette-shopping-plan';
import { santaLetterPlan } from '@/schemas/santa-letter-plan';

const target = shoppingPlanSchema.shape.targets.element.omit({
  optionEvidence: true,
});
const axis = z.enum(['storage', 'colors', 'conditions']);
const actionTarget = target.extend({
  conditions: target.shape.conditions.default([]),
  comparator: z.enum(['strict', 'restore']).optional(),
  anchor: z.enum(['named', 'saved', 'focus', 'recommendation']),
  clear: z.array(axis).max(3).optional(),
  reuse: z
    .array(z.enum(['storage', 'conditions']))
    .max(2)
    .optional(),
  excludeConditions: target.shape.conditions.optional(),
});
export const actionSchema = shoppingPlanSchema.extend({
  targets: z.array(actionTarget).max(2),
  readAnchor: z.enum(['saved', 'focus', 'recommendation']).optional(),
  clearBudget: z.boolean().optional(),
  needsBudget: z.boolean().optional(),
});
export const seasonalActionSchema = actionSchema.extend({
  santaLetter: santaLetterPlan.optional(),
});
export type ShoppingAction = z.infer<typeof actionSchema>;
