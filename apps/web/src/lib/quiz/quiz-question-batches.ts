import { logger } from '@/lib/logger';
import type { GenerateQuizQuestionsOptions } from '@/lib/quiz/gemma-question-prompt';
import {
  assignFactsToBatches,
  isTopicFact,
} from '@/lib/quiz/quiz-fact-assignment';
import {
  pickQuizGenerationFailure,
  QuizGenerationClaimRejectedError,
} from '@/lib/quiz/quiz-generation-errors';
import type {
  QuizFact,
  QuizProductContext,
} from '@/lib/quiz/quiz-generation-facts';
import { partitionQuizQuestionsByClaim } from '@/lib/quiz/quiz-question-claim-partition';
import { createQuizQuestionDeduper } from '@/lib/quiz/quiz-question-dedupe';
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

export type QuizMissingReason =
  | 'generation_incomplete'
  | 'insufficient_distinct_facts';

export interface BatchedQuizGenerationResult {
  missingCount: number;
  missingReason?: QuizMissingReason;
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

interface PlannedBatch extends QuizBatchSlot {
  /** Facts exclusive to this batch (topic facts only); absent when ungrounded. */
  facts?: QuizFact[];
}

async function runSlot(
  slot: PlannedBatch,
  input: GenerateQuizQuestionsInBatchesInput,
  count: number,
  timeoutMs: number,
  generate: QuizBatchGenerator,
  usedFactIds: ReadonlySet<string> = new Set()
): Promise<GeneratedQuizQuestion[]> {
  const context = slot.facts
    ? {
        facts: [
          ...(input.productContext?.facts ?? []).filter(
            (fact) => !isTopicFact(fact)
          ),
          ...slot.facts.filter((fact) => !usedFactIds.has(fact.id)),
        ],
      }
    : input.productContext;
  return await generate({
    batch: { part: slot.part, parts: slot.parts },
    difficulty: input.difficulty,
    ...(slot.facts ? { factsExclusive: true } : {}),
    merchantName: input.merchantName,
    ...(context ? { productContext: context } : {}),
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
  const requestedSlots = planQuizBatches(
    input.topics,
    input.questionCountPerTopic,
    batchSize
  );
  const requestedCount = requestedSlots.reduce(
    (sum, slot) => sum + slot.count,
    0
  );
  const slots = assignFacts(requestedSlots, input.productContext?.facts);
  const plannedCount = slots.reduce((sum, slot) => sum + slot.count, 0);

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
  const deduper = createQuizQuestionDeduper(getDedupeIgnoreText(input));
  const usedFactIds = new Set<string>();

  const accept = (index: number, questions: GeneratedQuizQuestion[]) => {
    const slot = slots[index];
    if (!slot) return;
    const { accepted } = partitionQuizQuestionsByClaim(questions);
    for (const question of accepted) {
      if (kept[index]?.length === slot.count) break;
      if (!deduper.accept(question)) continue;
      for (const factId of question.factIds ?? []) usedFactIds.add(factId);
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
    // Exclusive-fact batches can only regenerate from facts not yet used.
    const regenCounts = shortfall.map((count, index) => {
      const facts = slots[index]?.facts;
      if (!facts) return count;
      return Math.min(
        count,
        facts.filter((fact) => !usedFactIds.has(fact.id)).length
      );
    });
    const regenIndexes = regenCounts.flatMap((count, index) =>
      count > 0 ? [index] : []
    );
    const regen = await Promise.allSettled(
      regenIndexes.map((index) => {
        const slot = slots[index] as PlannedBatch;
        return runSlot(
          slot,
          input,
          regenCounts[index] ?? 0,
          Math.min(QUIZ_BATCH_TIMEOUT_MS, remaining()),
          generate,
          usedFactIds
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
  if (missingCount === 0) return { missingCount, questions, requestedCount };

  const missingReason: QuizMissingReason =
    plannedCount < requestedCount
      ? 'insufficient_distinct_facts'
      : 'generation_incomplete';
  logger.warn({
    event: 'quiz_question_generation',
    message: 'Quiz generation returned a partial result',
    missingCount,
    missingReason,
    requestedCount,
  });
  return { missingCount, missingReason, questions, requestedCount };
}

/**
 * With topic facts, each batch gets its own disjoint facts and writes at most
 * one question per fact. Batches left without facts are dropped, which is what
 * makes a short fact list return fewer questions instead of repeats.
 */
function assignFacts(
  slots: QuizBatchSlot[],
  facts: readonly QuizFact[] | undefined
): PlannedBatch[] {
  if (!facts?.some(isTopicFact)) return slots;
  const assigned = assignFactsToBatches(
    facts,
    slots.map((slot) => slot.count)
  );
  return slots.flatMap((slot, index) => {
    const batchFacts = assigned[index] ?? [];
    const count = Math.min(slot.count, batchFacts.length);
    return count > 0 ? [{ ...slot, count, facts: batchFacts }] : [];
  });
}

function getDedupeIgnoreText(input: GenerateQuizQuestionsInBatchesInput) {
  const productNames = (input.productContext?.facts ?? [])
    .filter((fact) => fact.source === 'catalog' && fact.text.includes(': '))
    .map((fact) => fact.text.slice(0, fact.text.indexOf(': ')));
  return [...input.topics, ...productNames];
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
