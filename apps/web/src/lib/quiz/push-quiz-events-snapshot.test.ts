import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pushQuizEventsSnapshotToEdge } from './push-quiz-events-snapshot';

describe('pushQuizEventsSnapshotToEdge', () => {
  const originalUrl = process.env.QUIZ_EDGE_WORKER_URL;
  const originalSecret = process.env.QUIZ_INTERNAL_COORDINATOR_SECRET;

  beforeEach(() => {
    process.env.QUIZ_EDGE_WORKER_URL = 'https://quiz-edge.example.workers.dev';
    process.env.QUIZ_INTERNAL_COORDINATOR_SECRET = 'coord-secret-123';
  });

  afterEach(() => {
    process.env.QUIZ_EDGE_WORKER_URL = originalUrl;
    process.env.QUIZ_INTERNAL_COORDINATOR_SECRET = originalSecret;
  });

  it('pushes merchant events snapshot to Cloudflare admin endpoint', async () => {
    const fetchMock = vi.fn(
      async () => new Response('{"ok":true}', { status: 200 })
    );
    const result = await pushQuizEventsSnapshotToEdge(
      {
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        events: [{ id: 'evt-1', status: 'scheduled' }],
      },
      { fetchImpl: fetchMock as unknown as typeof fetch }
    );

    expect(result).toEqual({ pushed: true });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://quiz-edge.example.workers.dev/api/quiz/admin/events-snapshot',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('no-ops cleanly when edge worker env is missing', async () => {
    delete process.env.QUIZ_EDGE_WORKER_URL;
    const fetchMock = vi.fn();
    const result = await pushQuizEventsSnapshotToEdge(
      { merchantId: 'merchant-1', events: [] },
      { fetchImpl: fetchMock as unknown as typeof fetch }
    );
    expect(result).toEqual({
      pushed: false,
      reason: 'edge_worker_not_configured',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps generic coordinator outages distinct from committed mirror failures', async () => {
    const fetchImpl = async () =>
      Response.json(
        { code: 'QUIZ_CONTROL_STATE_UNAVAILABLE' },
        { status: 503 }
      );
    expect(
      await pushQuizEventsSnapshotToEdge(
        { merchantId: 'm', events: [] },
        { fetchImpl }
      )
    ).toEqual({ pushed: false, reason: 'http_503' });
  });
});
