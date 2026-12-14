import { shoppingPlanSchema } from '@/schemas/ekaette-shopping-plan';
import { requestedPhoneOptions } from './requested-phone-options';

// When the planner is unavailable, only a complete configuration question
// for one active device can be resolved without guessing the subject.
export function explicitPhoneRefinement(latest: string, model: string) {
  const options = requestedPhoneOptions(latest, true);
  if (!options) return;
  const { storage, conditions, colors } = options;
  if (!storage.length && !conditions.length && !colors.length) return;
  const result = shoppingPlanSchema.safeParse({
    intent: 'lookup',
    targets: [{ model, storage, colors, conditions, reference: 0 }],
    budget: null,
    priority: 'stock',
  });
  return result.success ? result.data : undefined;
}
