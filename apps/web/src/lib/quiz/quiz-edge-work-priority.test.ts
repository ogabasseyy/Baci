import { expect, it, vi } from 'vitest';
import type { QuizFinalizationClient } from './quiz-edge-auto-publish-queries';
import { readQuizEdgeWorkPriority } from './quiz-edge-work-priority';

const { fetchFinalized, queryRecent } = vi.hoisted(() => ({
  fetchFinalized: vi.fn(),
  queryRecent: vi.fn(),
}));
vi.mock(import('./quiz-edge-auto-publish-queries'), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchFinalizedEdgeEventsPage: fetchFinalized,
}));
vi.mock('./query-recent-quiz-events-for-edge', () => ({
  queryRecentQuizEventsForEdge: queryRecent,
}));

const event = [{ id: 'event' }];
const client = {} as QuizFinalizationClient;
const now = Date.parse('2026-12-05T10:00:00Z');
const probe = (data: typeof event | null) => ({
  abortSignal: vi.fn((_signal: AbortSignal) => ({
    limit: vi.fn().mockResolvedValue({ data, error: null }),
  })),
});

it.each([
  { recent: [], retained: [], live: [], priority: 'idle' },
  { recent: [], retained: event, live: [], priority: 'retained' },
  { recent: event, retained: event, live: [], priority: 'retained' },
  { recent: event, retained: [], live: event, priority: 'active' },
  { recent: event, retained: [], live: [], priority: 'quiet' },
  { recent: event, retained: [], live: null, priority: 'active' },
  { recent: null, retained: [], live: [], priority: 'active' },
  { recent: [], retained: null, live: [], priority: 'active' },
])('classifies recent $recent, retained $retained, and imminent $live as $priority', async ({
  recent,
  retained,
  live,
  priority,
}) => {
  queryRecent.mockReset();
  const recentProbe = probe(recent);
  const liveProbe = probe(live);
  queryRecent.mockReturnValueOnce(recentProbe).mockReturnValueOnce(liveProbe);
  fetchFinalized.mockResolvedValue({ data: retained, error: null });

  expect(await readQuizEdgeWorkPriority(client, now)).toBe(priority);
  expect(queryRecent).toHaveBeenNthCalledWith(1, client, now);
  expect(recentProbe.abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  if (recent?.length && retained !== null) {
    expect(queryRecent).toHaveBeenNthCalledWith(2, client, now, now + 120_000);
    expect(liveProbe.abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(liveProbe.abortSignal.mock.calls[0]?.[0]).not.toBe(
      recentProbe.abortSignal.mock.calls[0]?.[0]
    );
  } else {
    expect(queryRecent).toHaveBeenCalledTimes(1);
  }
  expect(fetchFinalized).toHaveBeenLastCalledWith(
    client,
    '2026-11-28T10:00:00.000Z',
    null,
    1,
    expect.any(AbortSignal)
  );
});

it('fails open to bounded publication when a presence probe times out', async () => {
  queryRecent.mockReset();
  queryRecent.mockReturnValueOnce(probe(event)).mockReturnValueOnce({
    abortSignal: () => ({
      limit: vi
        .fn()
        .mockRejectedValue(new DOMException('Request aborted', 'TimeoutError')),
    }),
  });
  fetchFinalized.mockResolvedValue({ data: [], error: null });
  expect(await readQuizEdgeWorkPriority(client, now)).toBe('active');
});
