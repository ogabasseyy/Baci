import z from 'zod';
import { shoppingPlanSchema } from '@/schemas/ekaette-shopping-plan';
import { santaLetterPlan } from '@/schemas/santa-letter-plan';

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
// The model always proposes an editable target. A bare read is an internal
// optimization. A model cannot select a path which discards option edits.
export const proposedActionSchema = actionSchema
  .omit({ readAnchor: true, selectionIndex: true })
  .extend({
    // Google accepts string enums only. Express the same two numeric slots
    // with bounds on the wire and preserve the narrow index type in code.
    modelPreference: z
      .number()
      .int()
      .min(0)
      .max(1)
      .transform((n): 0 | 1 => (n === 0 ? 0 : 1))
      .nullable()
      .optional(),
    unchangedSelection: z.boolean().optional(),
    // Providers may serialize an unused optional array as empty. Validate
    // nonempty entries and require them for actual inspection advice.
    checks: z
      .array(shoppingPlanSchema.shape.checks.unwrap().element)
      .max(3)
      .transform((checks) => (checks.length ? checks : undefined))
      .optional(),
    intent: shoppingPlanSchema.shape.intent.exclude(['recheck']),
    decisionNeed: shoppingPlanSchema.shape.decisionNeed.catch(undefined),
  })
  .refine((action) => action.intent !== 'advice' || !!action.checks?.length, {
    message: 'Advice requires inspection checks',
  })
  .refine(
    (action) => {
      if (action.intent === 'compare') return action.targets.length === 2;
      return (
        !['lookup', 'recommend'].includes(action.intent) ||
        action.targets.length > 0 ||
        (action.intent === 'recommend' && action.buyingGoal?.explain === true)
      );
    },
    { message: 'Shopping decisions require explicit targets' }
  );
export const seasonalActionSchema = proposedActionSchema.safeExtend({
  santaLetter: santaLetterPlan.optional(),
});
export type ShoppingAction = z.infer<typeof actionSchema>;
