import { afterEach, expect, it, vi } from 'vitest';
import { readQuizManifestAttempt } from './read-quiz-manifest-attempt';

vi.mock('server-only', () => ({}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('proxies the caller over the scoped Worker transport without redirects or caching', async () => {
  vi.stubEnv('QUIZ_EDGE_WORKER_URL', 'https://edge.test');
  vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', 'secret');
  const payload = { availability: 'final' };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(payload))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  const caller = {
    kind: 'result' as const,
    attemptId: 'attempt',
    userId: 'user',
  };

  await expect(readQuizManifestAttempt(caller)).resolves.toEqual(payload);
  expect(fetch).toHaveBeenCalledWith(
    'https://edge.test/api/quiz/admin/manifest-attempt',
    expect.objectContaining({
      cache: 'no-store',
      redirect: 'error',
      body: JSON.stringify(caller),
      headers: expect.objectContaining({ Authorization: 'Bearer secret' }),
    })
  );
  await expect(readQuizManifestAttempt(caller)).resolves.toBeNull();
});

it('distinguishes a missing breakdown from a Worker outage', async () => {
  vi.stubEnv('QUIZ_EDGE_WORKER_URL', 'https://edge.test');
  vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', 'secret');
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(null))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
  );
  const request = {
    kind: 'answer-breakdown' as const,
    eventId: 'event',
    attemptId: 'attempt',
    userId: 'user',
    customerId: 'customer',
    roomId: 'room',
  };

  await expect(readQuizManifestAttempt(request)).resolves.toBeNull();
  await expect(readQuizManifestAttempt(request)).rejects.toThrow(
    'Quiz Edge breakdown read failed'
  );
});
