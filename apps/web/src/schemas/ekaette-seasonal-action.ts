import { santaLetterPlan } from '@/schemas/santa-letter-plan';
import { proposedActionSchema } from './ekaette-proposed-action';
export const seasonalActionSchema = proposedActionSchema.safeExtend({
  santaLetter: santaLetterPlan.optional(),
});
