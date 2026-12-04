import { afterEach, expect, it, vi } from 'vitest';
import { fetchOriginWinnerAward } from './fetch-origin-winner-award';

const eventId = '11111111-1111-4111-8111-111111111111';
const attemptId = '22222222-2222-4222-8222-222222222222';
const origin = 'https://origin.test/';
const authorizationHeader = 'Bearer synthetic-token';

afterEach(() => vi.unstubAllGlobals());

it('forwards the winner event to the authenticated origin read', async () => {
  const claim = { token: 'claim', expiresAt: '2026-12-05T10:00:00.000Z' };
  const fetch = vi.fn().mockResolvedValue(
    Response.json({
      availability: 'final',
      claim,
    })
  );
  vi.stubGlobal('fetch', fetch);

  await expect(
    fetchOriginWinnerAward(origin, {
      attemptId,
      eventId,
      authorizationHeader,
    })
  ).resolves.toEqual({ claim });
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    `https://origin.test/api/quiz/attempts/${attemptId}/result?eventId=${eventId}`,
    {
      method: 'GET',
      headers: {
        Authorization: authorizationHeader,
        'X-Baci-Quiz-Contract': '2',
      },
    }
  );
});
