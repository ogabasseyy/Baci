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
const probe = (data: { id: string; starts_at?: string }[] | null) => ({
  abortSignal: vi.fn((_signal: AbortSignal) => ({
    limit: vi.fn().mockResolvedValue({ data, error: null }),
  })),
});

const entering = [{ id: 'near', starts_at: '2026-12-05T10:01:00Z' }];
const future = [{ id: 'quiet', starts_at: '2026-12-05T10:02:30Z' }];

it.each([
  { recent: [], retained: [], live: [], kind: 'idle' },
  { recent: [], retained: event, live: [], kind: 'retained' },
  { recent: event, retained: event, live: [], kind: 'retained' },
  { recent: event, retained: [], live: entering, kind: 'active' },
  { recent: event, retained: [], live: [], kind: 'quiet' },
  { recent: event, retained: [], live: future, kind: 'quiet', starts: 30_000 },
  {
    recent: event,
    retained: event,
    live: future,
    kind: 'retained',
    starts: 30_000,
  },
  { recent: event, retained: [], live: null, kind: 'active' },
  { recent: null, retained: [], live: [], kind: 'active' },
  { recent: [], retained: null, live: [], kind: 'active' },
])('classifies recent $recent, retained $retained, and earliest start $live as $kind', async ({
  recent,
  retained,
  live,
  kind,
  starts,
}) => {
  queryRecent.mockReset();
  const recentProbe = probe(recent);
  const liveProbe = probe(live);
  queryRecent.mockReturnValueOnce(recentProbe).mockReturnValueOnce(liveProbe);
  fetchFinalized.mockResolvedValue({ data: retained, error: null });

  expect(await readQuizEdgeWorkPriority(client, now)).toEqual({
    kind,
    ...(starts && { startWindowAtMs: now + starts }),
  });
  expect(queryRecent).toHaveBeenNthCalledWith(1, client, now);
  expect(recentProbe.abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  if (recent?.length && retained !== null) {
    expect(queryRecent).toHaveBeenNthCalledWith(2, client, now, {
      startCandidatesOnly: true,
    });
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
  expect(await readQuizEdgeWorkPriority(client, now)).toEqual({
    kind: 'active',
  });
});
