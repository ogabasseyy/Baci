import { describe, expect, it } from 'vitest';
import { assignFactsToBatches } from './quiz-fact-assignment';
import type { QuizFact } from './quiz-generation-facts';

const fact = (n: number, source: QuizFact['source'] = 'catalog'): QuizFact => ({
  id: `f${n}`,
  source,
  text: `Fact ${n}.`,
});

const ids = (batches: QuizFact[][]) => batches.map((b) => b.map((f) => f.id));

describe('assignFactsToBatches', () => {
  it('gives each batch a disjoint subset, round-robin', () => {
    const assigned = assignFactsToBatches(
      [fact(1), fact(2), fact(3), fact(4), fact(5), fact(6)],
      [3, 3]
    );
    expect(ids(assigned)).toEqual([
      ['f1', 'f3', 'f5'],
      ['f2', 'f4', 'f6'],
    ]);
  });

  it('never repeats a fact across batches and ignores brand facts', () => {
    const assigned = assignFactsToBatches(
      [fact(1, 'brand'), fact(2), fact(3), fact(4), fact(5), fact(6), fact(7)],
      [2, 2, 2]
    );
    const all = assigned.flat().map((f) => f.id);
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain('f1');
    expect(all).toHaveLength(6);
  });

  it('fills each batch up to its question count before dealing spares', () => {
    const assigned = assignFactsToBatches(
      [fact(1), fact(2), fact(3), fact(4), fact(5)],
      [1, 3]
    );
    expect(assigned[0]?.length).toBeGreaterThanOrEqual(1);
    expect(assigned[1]?.length).toBeGreaterThanOrEqual(3);
    expect(assigned.flat()).toHaveLength(5);
  });

  it('leaves later batches short when there are fewer facts than questions', () => {
    const assigned = assignFactsToBatches([fact(1), fact(2)], [2, 2, 2]);
    expect(assigned.flat()).toHaveLength(2);
    expect(assigned.some((batch) => batch.length === 0)).toBe(true);
  });
});
