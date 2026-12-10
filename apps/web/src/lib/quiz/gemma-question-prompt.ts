import type { QuizProductContext } from '@/lib/quiz/quiz-generation-facts';
import type { MerchantQuizGenerationInput } from '@/schemas/quiz';

export type GenerateQuizQuestionsOptions = Pick<
  MerchantQuizGenerationInput,
  'difficulty' | 'questionCountPerTopic' | 'topics'
> & {
  /** Position of this request within a larger split batch plan. */
  batch?: { part: number; parts: number };
  /** True when productContext.facts are exclusive to this batch. */
  factsExclusive?: boolean;
  merchantName: string;
  productContext?: string | QuizProductContext;
  /** Absolute budget for this request; defaults to the generator timeout. */
  timeoutMs?: number;
};

const MIN_COMPLETION_TOKENS = 2400;
const MAX_COMPLETION_TOKENS = 8192;
const COMPLETION_TOKENS_PER_QUESTION = 220;

export const QUIZ_QUESTION_SYSTEM_PROMPT =
  'You are a quiz question writer for Baci merchants. Return strict JSON with a questions array. Each question needs topic, difficulty, prompt, options, correctOptionId, and explanation. Options must be objects shaped like {"id":"a","label":"Answer"} and correctOptionId must be an option id string.';

const GROUNDED_INSTRUCTIONS = [
  "productContext.facts is the ONLY source of truth about the merchant's named product, prize, or sponsor. Build every question about that product from these facts and nothing else.",
  'Do not fall back to generic concept questions (such as what a display technology means) when facts are supplied. Do not add specifications, prices, or claims that no fact states.',
  'Every question must include factIds: an array with the id of each fact it relies on (for example ["f1"]). Only use ids that exist in productContext.facts.',
  'If the facts cannot support a unique correct answer for a question, write a different question from another fact instead of inventing details.',
];

const UNGROUNDED_FALLBACK_INSTRUCTION =
  'Stable historical launch milestones are allowed when confidently known, such as the first model in a named family to adopt a connector. The milestone allowance does not permit exact specifications without productContext. When context is absent or uncertain, stay on the requested topic using stable concepts such as what screen resolution measures.';

function hasFacts(context: GenerateQuizQuestionsOptions['productContext']) {
  // Brand identity alone (prize/sponsor names) cannot support topic questions.
  return (
    typeof context === 'object' &&
    context.facts.some((fact) => fact.source !== 'brand')
  );
}

export function buildQuizQuestionPrompt(
  input: GenerateQuizQuestionsOptions
): string {
  const grounded = hasFacts(input.productContext);
  return JSON.stringify(
    {
      difficulty: input.difficulty,
      instructions: [
        'Generate multiple-choice questions for a merchant prize quiz.',
        'Use concise, stable facts with exactly one unambiguously correct option. Prefer definitions, standards, how features work, or trade-offs with a clearly stated condition.',
        'Never ask about popularity, what is most common, best-selling models, market share, or the latest products. A year or region alone does not establish prevalence.',
        'Use an exact model specification (such as resolution, battery capacity, RAM, or camera megapixels) only if productContext explicitly supplies that fact for the precise model and variant. This requirement applies to the question, options, and explanation.',
        grounded ? GROUNDED_INSTRUCTIONS[0] : UNGROUNDED_FALLBACK_INSTRUCTION,
        ...(grounded ? GROUNDED_INSTRUCTIONS.slice(1) : []),
        ...(grounded && input.factsExclusive
          ? [
              `Write exactly ${input.questionCountPerTopic} question(s), each built from a different fact in productContext.facts. Use each fact at most once and never ask the same thing twice. Do not write questions from brand-identity facts such as the prize or sponsor name.`,
            ]
          : []),
        ...(input.batch && input.batch.parts > 1
          ? [
              `This is part ${input.batch.part} of ${input.batch.parts} for this topic. Other parts are generated separately, so cover a distinct angle and avoid the most obvious question.`,
            ]
          : []),
        'Keep explanations factual and do not add claims that the question does not need.',
        'Each option must be an object with id and label fields; never return options as plain strings.',
        'Use option ids "a", "b", "c", and "d"; correctOptionId must be the matching id string, never a number.',
        'Return JSON only. No markdown.',
      ],
      requiredJsonShape: {
        questions: [
          {
            correctOptionId: 'a',
            difficulty: input.difficulty,
            explanation: 'Short explanation for the correct answer.',
            ...(grounded ? { factIds: ['f1'] } : {}),
            options: [
              { id: 'a', label: 'First answer' },
              { id: 'b', label: 'Second answer' },
              { id: 'c', label: 'Third answer' },
              { id: 'd', label: 'Fourth answer' },
            ],
            prompt: 'Question text?',
            topic: input.topics[0],
          },
        ],
      },
      merchantName: input.merchantName,
      ...(input.productContext != null
        ? { productContext: input.productContext }
        : {}),
      questionCountPerTopic: input.questionCountPerTopic,
      topics: input.topics,
    },
    null,
    2
  );
}

export function getQuizQuestionCompletionTokenBudget(
  input: GenerateQuizQuestionsOptions
): number {
  const totalQuestions = input.topics.length * input.questionCountPerTopic;
  return Math.min(
    MAX_COMPLETION_TOKENS,
    Math.max(
      MIN_COMPLETION_TOKENS,
      totalQuestions * COMPLETION_TOKENS_PER_QUESTION
    )
  );
}
