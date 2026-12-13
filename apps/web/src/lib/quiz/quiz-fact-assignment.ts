import type { QuizFact } from '@/lib/quiz/quiz-generation-facts';

export function isTopicFact(fact: QuizFact): boolean {
  // Brand identity facts (prize/sponsor names) give context but cannot anchor a question.
  return fact.source !== 'brand';
}

/**
 * Deals topic facts across batches so no two batches share a fact. Pass one
 * round-robins until every batch has as many facts as questions it must write;
 * any facts left over are dealt round-robin as spares.
 */
export function assignFactsToBatches(
  facts: readonly QuizFact[],
  counts: readonly number[]
): QuizFact[][] {
  const assigned: QuizFact[][] = counts.map(() => []);
  if (counts.length === 0) return assigned;

  const pool = facts.filter(isTopicFact);
  let next = 0;

  const needsMore = (index: number) =>
    (assigned[index]?.length ?? 0) < (counts[index] ?? 0);

  while (next < pool.length && counts.some((_, index) => needsMore(index))) {
    for (let index = 0; index < counts.length && next < pool.length; index++) {
      const fact = pool[next];
      if (needsMore(index) && fact) {
        assigned[index]?.push(fact);
        next++;
      }
    }
  }

  for (let index = 0; next < pool.length; index = (index + 1) % counts.length) {
    const fact = pool[next++];
    if (fact) assigned[index]?.push(fact);
  }
  return assigned;
}
