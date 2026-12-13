import type { SantaLetterPlan } from '@/schemas/santa-letter-plan';

import { santaLetterAnswers } from './santa-letter-answers';
export function santaLetterReply(
  plan: SantaLetterPlan,
  phase: 'coming' | 'wishes'
) {
  const copy = santaLetterAnswers[plan.language];
  const lead =
    plan.topic === 'example'
      ? copy.example[plan.exampleFor ?? 'general']
      : copy[plan.topic];
  if (plan.topic === 'privacy') return { text: lead, showWriter: false };
  const repeatWindow = plan.topic === 'timing' || plan.topic === 'draft';
  return {
    text: plan.followUp && !repeatWindow ? lead : `${lead} ${copy[phase]}`,
    showWriter: true,
  };
}
