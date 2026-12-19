import z from 'zod';
import { shoppingPlanSchema } from '@/schemas/ekaette-shopping-plan';
import { actionSchema } from './ekaette-shopping-action';
// The model always proposes an editable target. A bare read is an internal
// optimization. A model cannot select a path which discards option edits.
export const proposedActionSchema = actionSchema
  .omit({ readAnchor: true, selectionIndex: true, technicalTopic: true })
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
      // A recommendation may still need a shortlist. The planner converts
      // unbound decisions to guidance before any catalog action can run.
      if (action.intent === 'compare') return action.targets.length === 2;
      return action.intent !== 'lookup' || action.targets.length > 0;
    },
    { message: 'Shopping decisions require explicit targets' }
  );
