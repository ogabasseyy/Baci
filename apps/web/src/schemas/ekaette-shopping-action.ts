import z from 'zod';
import { shoppingPlanSchema } from '@/schemas/ekaette-shopping-plan';

const target = shoppingPlanSchema.shape.targets.element.omit({
  optionEvidence: true,
});
const axis = z.enum(['storage', 'colors', 'conditions']);
const unitHealth = z.enum(['question', 'requirement']).optional();
const actionTarget = target.extend({
  unitHealth,
  adoptCondition: z.boolean().optional(),
  availableOptions: axis.optional(),
  reference: z
    .number()
    .int()
    .min(0)
    .max(5)
    .nullable()
    .transform((value) => value ?? undefined)
    .optional(),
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
  unitHealth,
  readAnchor: z.enum(['saved', 'focus', 'recommendation']).optional(),
  clearBudget: z.boolean().optional(),
  needsBudget: z.boolean().optional(),
});
export type ShoppingAction = z.infer<typeof actionSchema>;
