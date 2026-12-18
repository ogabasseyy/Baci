import { afterEach, expect, it, vi } from 'vitest';
import { readQuizManifestLeaderboard } from './read-quiz-manifest-leaderboard';

vi.mock('server-only', () => ({}));
const reader = {
  eventId: 'event',
  userId: 'user',
  customerId: 'customer',
  merchantId: 'merchant',
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('uses the internal transport and strips unexpected identity properties', async () => {
  vi.stubEnv('QUIZ_EDGE_WORKER_URL', 'https://edge.test');
  vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', 'test-coordinator-secret');
  const board = {
    status: 'published',
    entries: [],
    currentPlayer: null,
    participantCount: 2,
  };
  const fetch = vi
    .fn()
    .mockResolvedValue(Response.json({ ...board, customerId: 'private' }));
  vi.stubGlobal('fetch', fetch);

  await expect(readQuizManifestLeaderboard(reader)).resolves.toEqual(board);

  expect(fetch).toHaveBeenCalledWith(
    'https://edge.test/api/quiz/admin/manifest-leaderboard',
    expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({
        Authorization: 'Bearer test-coordinator-secret',
      }),
      body: JSON.stringify(reader),
      redirect: 'error',
      cache: 'no-store',
    })
  );
});

it('does not mistake a pending shard or a transport error for published standings', async () => {
  vi.stubEnv('QUIZ_EDGE_WORKER_URL', 'https://edge.test');
  vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', 'test-coordinator-secret');
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        status: 'live_hidden',
        entries: [],
        currentPlayer: null,
        participantCount: null,
      })
    )
    .mockRejectedValueOnce(new Error('network'));
  vi.stubGlobal('fetch', fetch);

  await expect(readQuizManifestLeaderboard(reader)).resolves.toBeNull();
  await expect(readQuizManifestLeaderboard(reader)).resolves.toBeNull();
});
