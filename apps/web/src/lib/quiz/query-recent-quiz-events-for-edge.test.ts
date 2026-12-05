import { expect, it, vi } from 'vitest';
import { queryRecentQuizEventsForEdge } from './query-recent-quiz-events-for-edge';
import type { QuizFinalizationClient } from './quiz-edge-auto-publish-queries';

it('keeps recently cancelled and finalized events eligible for the same snapshot scan', () => {
  const builder = {
    eq: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    lte: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
  };
  const from = vi.fn(() => builder);
  const client = { from } as unknown as QuizFinalizationClient;
  queryRecentQuizEventsForEdge(client, Date.parse('2026-12-05T10:00:00Z'));

  expect(from).toHaveBeenCalledWith('quiz_events');
  expect(builder.eq).toHaveBeenCalledWith('contract_version', 2);
  expect(builder.in).toHaveBeenCalledWith('status', [
    'scheduled',
    'active',
    'completed',
    'cancelled',
  ]);
  expect(builder.gte).toHaveBeenCalledWith(
    'ends_at',
    '2026-12-05T09:45:00.000Z'
  );
  expect(builder.lte).not.toHaveBeenCalled();
  queryRecentQuizEventsForEdge(
    client,
    Date.parse('2026-12-05T10:00:00Z'),
    Date.parse('2026-12-05T10:02:00Z')
  );
  expect(builder.in).toHaveBeenLastCalledWith('status', [
    'scheduled',
    'active',
  ]);
  expect(builder.lte).toHaveBeenCalledWith(
    'starts_at',
    '2026-12-05T10:02:00.000Z'
  );
});
