import { santaLetterPlan } from '@/schemas/santa-letter-plan';
import { proposedActionSchema } from './proposed-action-schema';
export const seasonalActionSchema = proposedActionSchema.safeExtend({
  santaLetter: santaLetterPlan.optional(),
});
