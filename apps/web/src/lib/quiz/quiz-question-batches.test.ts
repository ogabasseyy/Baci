import { describe, expect, it, vi } from 'vitest';
import type { GeneratedQuizQuestion } from '@/schemas/quiz';
import { QuizGenerationTimeoutError } from './quiz-generation-errors';
import type { QuizFact } from './quiz-generation-facts';
import {
  generateQuizQuestionsInBatches,
  planQuizBatches,
  type QuizBatchGenerator,
} from './quiz-question-batches';
import { partitionQuizQuestionsByClaim } from './quiz-question-claim-partition';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

function question(
  topic: string,
  n: number,
  overrides: Partial<GeneratedQuizQuestion> = {}
): GeneratedQuizQuestion {
  return {
    correctOptionId: 'a',
    difficulty: 'standard',
    explanation: 'Because of the stated fact.',
    options: [
      { id: 'a', label: `Option ${n}` },
      { id: 'b', label: 'Other' },
    ],
    prompt: `${topic} subject ${n} concerning widget${n} gadget${n}?`,
    topic,
    ...overrides,
  };
}

const input = {
  difficulty: 'standard' as const,
  merchantName: 'Ogabassey',
  questionCountPerTopic: 5,
  topics: ['Alpha', 'Beta'],
};

describe('planQuizBatches', () => {
  it('splits each topic into balanced batches of at most 4', () => {
    expect(planQuizBatches(['A', 'B'], 5)).toEqual([
      { count: 3, part: 1, parts: 2, topic: 'A' },
      { count: 2, part: 2, parts: 2, topic: 'A' },
      { count: 3, part: 1, parts: 2, topic: 'B' },
      { count: 2, part: 2, parts: 2, topic: 'B' },
    ]);
    expect(planQuizBatches(['A'], 3)).toEqual([
      { count: 3, part: 1, parts: 1, topic: 'A' },
    ]);
  });
});

describe('generateQuizQuestionsInBatches', () => {
  it('runs batches concurrently and merges results in plan order', async () => {
    let counter = 0;
    const generate: QuizBatchGenerator = vi.fn(async (request) => {
      const topic = request.topics[0] as string;
      // Later batches resolve first to prove order comes from the plan.
      await new Promise((resolve) =>
        setTimeout(resolve, topic === 'Alpha' ? 20 : 1)
      );
      return Array.from({ length: request.questionCountPerTopic }, () =>
        question(topic, ++counter)
      );
    });

    const result = await generateQuizQuestionsInBatches(input, { generate });

    expect(generate).toHaveBeenCalledTimes(4);
    expect(result.missingCount).toBe(0);
    expect(result.questions).toHaveLength(10);
    expect(result.questions.slice(0, 5).every((q) => q.topic === 'Alpha')).toBe(
      true
    );
    expect(result.questions.slice(5).every((q) => q.topic === 'Beta')).toBe(
      true
    );
  });

  it('returns a partial result with the missing count when one batch fails', async () => {
    let counter = 0;
    const generate: QuizBatchGenerator = vi.fn(async (request) => {
      if (request.topics[0] === 'Beta' && request.batch?.part === 2) {
        throw new Error('provider exploded');
      }
      return Array.from({ length: request.questionCountPerTopic }, () =>
        question(request.topics[0] as string, ++counter)
      );
    });

    const result = await generateQuizQuestionsInBatches(input, { generate });

    expect(result.questions).toHaveLength(8);
    expect(result.missingCount).toBe(2);
    expect(result.requestedCount).toBe(10);
  });

  it('rethrows the underlying failure when every batch fails', async () => {
    const generate: QuizBatchGenerator = vi.fn(async () => {
      throw new QuizGenerationTimeoutError();
    });

    await expect(
      generateQuizQuestionsInBatches(input, { generate })
    ).rejects.toBeInstanceOf(QuizGenerationTimeoutError);
  });

  it('drops only claim-flagged questions and regenerates the dropped count once', async () => {
    let counter = 0;
    const generate: QuizBatchGenerator = vi.fn(async (request) => {
      const topic = request.topics[0] as string;
      const flagged = counter === 0;
      return Array.from({ length: request.questionCountPerTopic }, (_, i) =>
        question(topic, ++counter, {
          options:
            flagged && i === 0
              ? [
                  { id: 'a', label: 'A widely used standard' },
                  { id: 'b', label: 'Other' },
                ]
              : [
                  { id: 'a', label: `Option ${counter}` },
                  { id: 'b', label: 'Other' },
                ],
        })
      );
    });

    const result = await generateQuizQuestionsInBatches(
      { ...input, questionCountPerTopic: 3, topics: ['Alpha'] },
      { generate }
    );

    expect(generate).toHaveBeenCalledTimes(2);
    expect(vi.mocked(generate).mock.calls[1]?.[0].questionCountPerTopic).toBe(
      1
    );
    expect(result.questions).toHaveLength(3);
    expect(result.missingCount).toBe(0);
    expect(
      partitionQuizQuestionsByClaim(result.questions).rejected
    ).toHaveLength(0);
  });

  it('skips regeneration when the remaining budget is too small', async () => {
    const generate: QuizBatchGenerator = vi.fn(async (request) => [
      question('Alpha', 1, {
        explanation: 'This is the best-selling model.',
      }),
      ...Array.from({ length: request.questionCountPerTopic - 1 }, (_, i) =>
        question('Alpha', i + 2)
      ),
    ]);
    let tick = 0;
    const now = () => (tick += 90_000);

    const result = await generateQuizQuestionsInBatches(
      { ...input, questionCountPerTopic: 3, topics: ['Alpha'] },
      { generate, now }
    );

    expect(generate).toHaveBeenCalledTimes(1);
    expect(result.questions).toHaveLength(2);
    expect(result.missingCount).toBe(1);
  });

  it('fails with a claim rejection only when no valid question remains', async () => {
    const generate: QuizBatchGenerator = vi.fn(async (request) =>
      Array.from({ length: request.questionCountPerTopic }, (_, i) =>
        question('Alpha', i + 1, {
          explanation: 'The most popular phone in the world.',
        })
      )
    );

    await expect(
      generateQuizQuestionsInBatches(
        { ...input, questionCountPerTopic: 2, topics: ['Alpha'] },
        { generate }
      )
    ).rejects.toThrow('unsupported claim');
  });

  it('passes the productContext to every batch', async () => {
    const productContext = {
      facts: [{ id: 'f1', source: 'merchant_note' as const, text: 'Fact.' }],
    };
    const generate: QuizBatchGenerator = vi.fn(async (request) =>
      Array.from({ length: request.questionCountPerTopic }, (_, i) =>
        question(request.topics[0] as string, i + 1)
      )
    );

    await generateQuizQuestionsInBatches(
      { ...input, productContext },
      { generate }
    );

    for (const [request] of vi.mocked(generate).mock.calls) {
      expect(request.productContext).toEqual(productContext);
    }
  });

  it('does not treat prompts that differ only by symbols as duplicates', async () => {
    const generate: QuizBatchGenerator = vi.fn(async () => [
      question('Alpha', 1, {
        prompt: 'Which keyword declares a class in C++?',
      }),
      question('Alpha', 2, { prompt: 'Which keyword declares a class in C#?' }),
    ]);

    const result = await generateQuizQuestionsInBatches(
      { ...input, questionCountPerTopic: 2, topics: ['Alpha'] },
      { generate }
    );

    expect(result.questions).toHaveLength(2);
  });

  it('still drops identical prompts across batches', async () => {
    const generate: QuizBatchGenerator = vi.fn(async (request) =>
      Array.from({ length: request.questionCountPerTopic }, () =>
        question('Alpha', 1, { prompt: 'Same prompt here?' })
      )
    );

    const result = await generateQuizQuestionsInBatches(
      { ...input, questionCountPerTopic: 5, topics: ['Alpha'] },
      { generate }
    );

    expect(result.questions).toHaveLength(1);
  });

  describe('with catalog facts', () => {
    const facts = Array.from({ length: 6 }, (_, i) => ({
      id: `f${i + 1}`,
      source: 'catalog' as const,
      text: `Phone: spec number ${i + 1}.`,
    }));
    const grounded = {
      ...input,
      productContext: { facts },
      questionCountPerTopic: 6,
      topics: ['Phone specs'],
    };

    // Writes one distinct question per assigned fact, citing it.
    const factualGenerator = (): QuizBatchGenerator =>
      vi.fn(async (request) => {
        const ctx =
          typeof request.productContext === 'object'
            ? request.productContext.facts
            : [];
        return ctx
          .slice(0, request.questionCountPerTopic)
          .map((fact: QuizFact, i: number) =>
            question('Phone specs', i, {
              factIds: [fact.id],
              options: [
                { id: 'a', label: `Answer for ${fact.id}` },
                { id: 'b', label: 'Other' },
              ],
              prompt: `Distinct topic ${fact.id} zebra${fact.id}?`,
            })
          );
      });

    it('gives parallel batches disjoint facts and marks them exclusive', async () => {
      const generate = factualGenerator();
      const result = await generateQuizQuestionsInBatches(grounded, {
        generate,
      });

      const seen = new Set<string>();
      for (const [request] of vi.mocked(generate).mock.calls) {
        expect(request.factsExclusive).toBe(true);
        const ctx =
          typeof request.productContext === 'object'
            ? request.productContext.facts
            : [];
        for (const fact of ctx) {
          expect(seen.has(fact.id)).toBe(false);
          seen.add(fact.id);
        }
      }
      expect(seen.size).toBe(6);
      expect(result.questions).toHaveLength(6);
      expect(result.missingCount).toBe(0);
    });

    it('returns fewer questions with insufficient_distinct_facts instead of padding', async () => {
      const generate = factualGenerator();
      const result = await generateQuizQuestionsInBatches(
        {
          ...grounded,
          productContext: { facts: facts.slice(0, 3) },
          questionCountPerTopic: 6,
        },
        { generate }
      );

      expect(result.questions).toHaveLength(3);
      expect(result.missingCount).toBe(3);
      expect(result.missingReason).toBe('insufficient_distinct_facts');
      expect(
        new Set(result.questions.flatMap((item) => item.factIds ?? [])).size
      ).toBe(3);
    });

    it('drops questions that repeat a fact set across batches and reports generation_incomplete', async () => {
      const generate: QuizBatchGenerator = vi.fn(async (request) =>
        Array.from({ length: request.questionCountPerTopic }, (_, i) =>
          question('Phone specs', i, {
            factIds: ['f1'],
            prompt: `Unique wording ${i} about ${request.batch?.part} flux${i}?`,
          })
        )
      );

      const result = await generateQuizQuestionsInBatches(grounded, {
        generate,
      });

      expect(result.questions).toHaveLength(1);
      expect(result.missingCount).toBe(5);
      expect(result.missingReason).toBe('generation_incomplete');
    });
  });
});
