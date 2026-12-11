import type { QuizQuestionVariant } from './contracts';
import { quizAnswerKeyHash } from './crypto';
import type { AttemptRow } from './room-archive-store';

type RecordedAnswer = {
  position: number;
  variant_id: string;
  selected_answer_hash: string | null;
  score_delta: number;
};

export async function buildRoomAnswerBreakdown(
  answerRows: readonly RecordedAnswer[],
  variants: ReadonlyMap<string, QuizQuestionVariant>,
  attempt?: Pick<
    AttemptRow,
    'close_reason' | 'current_position' | 'questions_json'
  >
) {
  // Closing the event clears the timer but keeps the cursor of the last issued question.
  const lastPlan =
    attempt?.close_reason === 'event_closed'
      ? (
          JSON.parse(attempt.questions_json) as {
            position: number;
            variantId: string;
          }[]
        )[attempt.current_position - 1]
      : undefined;
  const answers =
    lastPlan && answerRows.at(-1)?.position !== lastPlan.position
      ? [
          ...answerRows,
          {
            position: lastPlan.position,
            variant_id: lastPlan.variantId,
            selected_answer_hash: null,
            score_delta: 0,
          },
        ]
      : answerRows;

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
