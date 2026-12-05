import { expect, it, vi } from 'vitest';
import type { QuizFinalizationClient } from './quiz-edge-auto-publish-queries';
import { readQuizEdgeWorkPriority } from './quiz-edge-work-priority';

const { fetchFinalized, queryRecent } = vi.hoisted(() => ({
  fetchFinalized: vi.fn(),
  queryRecent: vi.fn(),
}));
vi.mock('./quiz-edge-auto-publish-queries', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('./quiz-edge-auto-publish-queries')
  >()),
  fetchFinalizedEdgeEventsPage: fetchFinalized,
}));
vi.mock('./query-recent-quiz-events-for-edge', () => ({
  queryRecentQuizEventsForEdge: queryRecent,
}));

it.each([
  { recent: [], retained: [], priority: 'idle' },
  { recent: [], retained: [{ id: 'final' }], priority: 'retained' },
  { recent: [{ id: 'scheduled' }], retained: [], priority: 'recent' },
  { recent: null, retained: [], priority: 'recent' },
  { recent: [], retained: null, priority: 'recent' },
])('classifies recent $recent and retained $retained as $priority', async ({
  recent,
  retained,
  priority,
}) => {
  const limit = vi.fn().mockResolvedValue({ data: recent, error: null });
  const abortSignal = vi.fn(() => ({ limit }));
  queryRecent.mockReturnValue({ abortSignal });
  fetchFinalized.mockResolvedValue({ data: retained, error: null });
  const client = {} as QuizFinalizationClient;
  const now = Date.parse('2026-12-05T10:00:00Z');

  expect(await readQuizEdgeWorkPriority(client, now)).toBe(priority);
  expect(queryRecent).toHaveBeenLastCalledWith(client, now);
  expect(limit).toHaveBeenCalledWith(1);
  expect(fetchFinalized).toHaveBeenLastCalledWith(
    client,
    '2026-11-28T10:00:00.000Z',
    null,
    1,
    expect.any(AbortSignal)
  );
});
