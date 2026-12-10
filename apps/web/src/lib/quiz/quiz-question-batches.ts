import { logger } from '@/lib/logger';
import type { GenerateQuizQuestionsOptions } from '@/lib/quiz/gemma-question-prompt';
import {
  pickQuizGenerationFailure,
  QuizGenerationClaimRejectedError,
} from '@/lib/quiz/quiz-generation-errors';
import type { QuizProductContext } from '@/lib/quiz/quiz-generation-facts';
import { partitionQuizQuestionsByClaim } from '@/lib/quiz/quiz-question-claim-partition';
import type { GeneratedQuizQuestion } from '@/schemas/quiz';

export const QUIZ_BATCH_SIZE = 4;
// Leaves headroom under the route's maxDuration (120s) for the draft RPC.
export const QUIZ_TOTAL_BUDGET_MS = 95_000;
export const QUIZ_BATCH_TIMEOUT_MS = 55_000;
export const QUIZ_MIN_REGENERATION_BUDGET_MS = 15_000;

export interface QuizBatchSlot {
  count: number;
  part: number;
  parts: number;
  topic: string;
}

export type QuizBatchGenerator = (
  input: GenerateQuizQuestionsOptions
) => Promise<GeneratedQuizQuestion[]>;

export interface GenerateQuizQuestionsInBatchesInput {
  difficulty: GenerateQuizQuestionsOptions['difficulty'];
  merchantName: string;
  productContext?: QuizProductContext;
  questionCountPerTopic: number;
  topics: string[];
}

export interface GenerateQuizQuestionsInBatchesOptions {
  batchSize?: number;
  generate: QuizBatchGenerator;
  now?: () => number;
  totalBudgetMs?: number;
}

export interface BatchedQuizGenerationResult {
  missingCount: number;
  questions: GeneratedQuizQuestion[];
  requestedCount: number;
}

/** Splits topics x count into ordered slots of at most `batchSize` questions. */
export function planQuizBatches(
  topics: readonly string[],
  questionCountPerTopic: number,
  batchSize: number = QUIZ_BATCH_SIZE
): QuizBatchSlot[] {
  const slots: QuizBatchSlot[] = [];
  for (const topic of topics) {
    const parts = Math.max(1, Math.ceil(questionCountPerTopic / batchSize));
    // Spread evenly so a topic of 5 becomes 3 + 2, not 4 + 1.
    const base = Math.floor(questionCountPerTopic / parts);
    const extra = questionCountPerTopic % parts;
    for (let part = 1; part <= parts; part++) {
      slots.push({
        count: base + (part <= extra ? 1 : 0),
        part,
        parts,
        topic,
      });
    }
  }
  return slots.filter((slot) => slot.count > 0);
}

function normalizePrompt(prompt: string): string {
  // Keep symbols such as + and # so "C++" and "C#" stay distinct.
  return prompt
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s?.!]+$/, '');
}

async function runSlot(
  slot: QuizBatchSlot,
  input: GenerateQuizQuestionsInBatchesInput,
  count: number,
  timeoutMs: number,
  generate: QuizBatchGenerator
): Promise<GeneratedQuizQuestion[]> {
  return await generate({
    batch: { part: slot.part, parts: slot.parts },
    difficulty: input.difficulty,
    merchantName: input.merchantName,
    ...(input.productContext ? { productContext: input.productContext } : {}),
    questionCountPerTopic: count,
    timeoutMs,
    topics: [slot.topic],
  });
}

/**
 * Generates questions as concurrent batches under one total budget. Failed
 * batches reduce the result instead of failing the request; claim-flagged
 * questions are dropped individually and their count regenerated once.
 */
export async function generateQuizQuestionsInBatches(
  input: GenerateQuizQuestionsInBatchesInput,
  {
    batchSize = QUIZ_BATCH_SIZE,
    generate,
    now = Date.now,
    totalBudgetMs = QUIZ_TOTAL_BUDGET_MS,
  }: GenerateQuizQuestionsInBatchesOptions
): Promise<BatchedQuizGenerationResult> {
  const startedAt = now();
  const remaining = () => totalBudgetMs - (now() - startedAt);
  const slots = planQuizBatches(
    input.topics,
    input.questionCountPerTopic,
    batchSize
  );
  const requestedCount = slots.reduce((sum, slot) => sum + slot.count, 0);

  const first = await Promise.allSettled(
    slots.map((slot) =>
      runSlot(
        slot,
        input,
        slot.count,
        Math.min(QUIZ_BATCH_TIMEOUT_MS, remaining()),
        generate
      )
    )
  );

  const errors: unknown[] = [];
  const kept: GeneratedQuizQuestion[][] = slots.map(() => []);
  const shortfall: number[] = slots.map(() => 0);
  const seen = new Set<string>();

  const accept = (index: number, questions: GeneratedQuizQuestion[]) => {
    const slot = slots[index];
    if (!slot) return;
    const { accepted } = partitionQuizQuestionsByClaim(questions);
    for (const question of accepted) {
      if (kept[index]?.length === slot.count) break;
      const key = normalizePrompt(question.prompt);
      if (seen.has(key)) continue;
      seen.add(key);
      kept[index]?.push(question);
    }
  };

  first.forEach((outcome, index) => {
    if (outcome.status === 'rejected') {
      errors.push(outcome.reason);
      return;
    }
    accept(index, outcome.value);
    shortfall[index] = (slots[index]?.count ?? 0) - (kept[index]?.length ?? 0);
  });

  if (
    shortfall.some((count) => count > 0) &&
    remaining() >= QUIZ_MIN_REGENERATION_BUDGET_MS
  ) {
    const regenIndexes = shortfall.flatMap((count, index) =>
      count > 0 ? [index] : []
    );
    const regen = await Promise.allSettled(
      regenIndexes.map((index) => {
        const slot = slots[index] as QuizBatchSlot;
        return runSlot(
          slot,
          input,
          shortfall[index] ?? 0,
          Math.min(QUIZ_BATCH_TIMEOUT_MS, remaining()),
          generate
        );
      })
    );
    regen.forEach((outcome, position) => {
      const index = regenIndexes[position];
      if (index === undefined) return;
      if (outcome.status === 'fulfilled') accept(index, outcome.value);
      else errors.push(outcome.reason);
    });
  }

  const questions = kept.flat();
  if (questions.length === 0) {
    if (errors.length > 0) throw pickQuizGenerationFailureError(errors);
    throw new QuizGenerationClaimRejectedError();
  }

  const missingCount = Math.max(0, requestedCount - questions.length);
  if (missingCount > 0) {
    logger.warn({
      event: 'quiz_question_generation',
      message: 'Quiz generation returned a partial result',
      missingCount,
      requestedCount,
    });
  }
  return { missingCount, questions, requestedCount };
}

/** Re-throws the most actionable underlying error so the route can classify it. */
function pickQuizGenerationFailureError(errors: readonly unknown[]): unknown {
  const picked = pickQuizGenerationFailure(errors);
  return (
    errors.find(
      (error) => pickQuizGenerationFailure([error]).code === picked.code
    ) ?? errors[0]
  );
}
