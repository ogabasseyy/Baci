import { expect, it } from 'vitest';
import type { QuizQuestionVariant } from './contracts';
import { quizAnswerKeyHash } from './crypto';
import { buildRoomAnswerBreakdown } from './room-answer-breakdown';

it('projects only answer labels in transcript order and preserves recorded scoring', async () => {
  const answerKeyHash = await quizAnswerKeyHash('option-a');
  const variant: QuizQuestionVariant = {
    id: 'v1',
    slotId: 'slot',
    prompt: 'What is two plus two?',
    options: [
      { id: 'option-a', label: 'Four' },
      { id: 'option-b', label: 'Five' },
    ],
    active: true,
    answerKeyHash,
  };
  const variants = new Map([[variant.id, variant]]);
  const answers = [
    {
      position: 1,
      variant_id: 'v1',
      selected_answer_hash: answerKeyHash,
      score_delta: 1,
    },
    // A correct selection submitted late did not earn a point.
    {
      position: 2,
      variant_id: 'v1',
      selected_answer_hash: answerKeyHash,
      score_delta: 0,
    },
    {
      position: 3,
      variant_id: 'v1',
      selected_answer_hash: null,
      score_delta: 0,
    },
  ];

  expect(await buildRoomAnswerBreakdown(answers, variants)).toEqual({
    breakdown: [
      {
        questionText: variant.prompt,
        selectedOptionLabel: 'Four',
        correctOptionLabel: 'Four',
        isCorrect: true,
      },
      {
        questionText: variant.prompt,
        selectedOptionLabel: 'Four',
        correctOptionLabel: 'Four',
        isCorrect: false,
      },
      {
        questionText: variant.prompt,
        selectedOptionLabel: null,
        correctOptionLabel: 'Four',
        isCorrect: false,
      },
    ],
  });
  expect(await buildRoomAnswerBreakdown(answers, new Map())).toBeNull();
});

it.each([
  ['a', 'b'],
  ['b', 'a'],
  ['b', 'missing'],
])('withholds breakdown for unsafe correct/selected hashes (%s/%s)', async (correctId, selectedId) => {
  const answerKeyHash = await quizAnswerKeyHash(correctId);
  const variant: QuizQuestionVariant = {
    id: 'v1',
    slotId: 'slot',
    prompt: 'A question',
    options: [
      { id: 'a', label: 'First' },
      { id: 'A', label: 'Second' },
      { id: 'b', label: 'Third' },
    ],
    active: true,
    answerKeyHash,
  };
  const variants = new Map([[variant.id, variant]]);
  const answer = {
    position: 1,
    variant_id: variant.id,
    selected_answer_hash: await quizAnswerKeyHash(selectedId),
    score_delta: 0,
  };
  const validVariant = {
    ...variant,
    id: 'v2',
    answerKeyHash: await quizAnswerKeyHash('b'),
  };
  variants.set(validVariant.id, validVariant);

  expect(
    await buildRoomAnswerBreakdown(
      [
        answer,
        {
          ...answer,
          position: 2,
          variant_id: validVariant.id,
          selected_answer_hash: null,
        },
      ],
      variants
    )
  ).toBeNull();
});
