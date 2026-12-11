import type { QuizQuestionVariant } from './contracts';
import { quizAnswerKeyHash } from './crypto';

type RecordedAnswer = {
  variant_id: string;
  selected_answer_hash: string | null;
  score_delta: number;
};

export async function buildRoomAnswerBreakdown(
  answers: readonly RecordedAnswer[],
  variants: ReadonlyMap<string, QuizQuestionVariant>
) {
  const questions = await Promise.all(
    answers.map(async (answer) => {
      const variant = variants.get(answer.variant_id);
      if (!variant) return null;
      const options = await Promise.all(
        variant.options.map(async ({ id, label }) => ({
          hash: await quizAnswerKeyHash(id),
          label,
        }))
      );
      const correct = options.find(
        (option) => option.hash === variant.answerKeyHash.toLowerCase()
      );
      if (!correct) return null;
      return {
        questionText: variant.prompt,
        selectedOptionLabel:
          options.find((option) => option.hash === answer.selected_answer_hash)
            ?.label ?? null,
        correctOptionLabel: correct.label,
        isCorrect: answer.score_delta > 0,
      };
    })
  );
  const breakdown = questions.filter((question) => question !== null);
  return breakdown.length ? { breakdown } : null;
}
