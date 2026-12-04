import { afterEach, expect, it, vi } from 'vitest';
import { claimQuizPlayerPassToken } from './claim-quiz-player-pass-token';

vi.mock('server-only', () => ({}));
const edgeOrigin = 'https://edge.example';
const claim = {
  eventId: 'event',
  userId: 'user',
  checkInRequestId: 'attempt',
  deviceHash: 'a'.repeat(64),
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('calls only the configured Worker with the private credential and no redirects', async () => {
  vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', 'fixture');
  const fetcher = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(null, { status: 204 }));
  await expect(
    claimQuizPlayerPassToken(edgeOrigin, 'limited-token', claim)
  ).resolves.toBe('accepted');
  expect(fetcher).toHaveBeenCalledWith(
    `${edgeOrigin}/api/quiz/admin/player-pass-token-claim`,
    expect.objectContaining({
      redirect: 'error',
      body: JSON.stringify(claim),
      headers: expect.objectContaining({
        Authorization: 'Bearer fixture',
        'X-Firebase-AppCheck': 'limited-token',
      }),
    })
  );
});

it('fails closed on replay, missing token/secret, or ambiguous Worker failure', async () => {
  vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', '');
  const fetcher = vi.spyOn(globalThis, 'fetch');
  await expect(claimQuizPlayerPassToken(edgeOrigin, null, claim)).resolves.toBe(
    'denied'
  );
  await expect(
    claimQuizPlayerPassToken(edgeOrigin, 'limited-token', claim)
  ).resolves.toBe('unavailable');
  expect(fetcher).not.toHaveBeenCalled();
  vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', 'fixture');
  fetcher.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await expect(
    claimQuizPlayerPassToken(edgeOrigin, 'limited-token', claim)
  ).resolves.toBe('denied');
  fetcher.mockRejectedValueOnce(new Error('network'));
  await expect(
    claimQuizPlayerPassToken(edgeOrigin, 'limited-token', claim)
  ).resolves.toBe('unavailable');
});
