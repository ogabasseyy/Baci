import type { MerchantQuizGenerationResponse } from '@/schemas/quiz';

export function buildPartialNoticeMessage(
  draft: Pick<
    MerchantQuizGenerationResponse,
    'missingCount' | 'missingReason' | 'questions'
  >
): string | null {
  if (!draft.missingCount) return null;
  const count = draft.questions.length;
  const summary = `Generated ${count} of ${count + draft.missingCount} questions.`;
  if (draft.missingReason === 'insufficient_distinct_facts') {
    return `${summary} There weren't enough distinct facts about the product. Add study-card notes or brand facts, then generate a new draft.`;
  }
  return `${summary} Review this draft, or generate a new draft to try again.`;
}

export function QuizPartialNotice({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      className="rounded-xl border bg-muted p-4 text-sm text-foreground"
      role="status"
    >
      {message}
    </p>
  );
}
