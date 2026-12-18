import { expect, it, vi } from 'vitest';
import { handleManifestArchiveRead } from './handle-manifest-archive-read';

const eventId = '11111111-1111-4111-8111-111111111111';
const secret = 'test-coordinator-secret';

function deps() {
  return {
    secret,
    countShards: vi.fn(() => 1),
    getShard: vi.fn(() => ({
      fetch: async (url: string) =>
        Response.json({ path: new URL(url).pathname }),
    })),
    getRoom: vi.fn(),
  };
}

it('leaves unrelated routes untouched without looking up dependencies', () => {
  const readers = deps();
  const request = new Request(
    'https://worker.test/api/quiz/admin/manifest-attempt'
  );
  expect(
    handleManifestArchiveRead(request, new URL(request.url).pathname, readers)
  ).toBeNull();
  expect(readers.countShards).not.toHaveBeenCalled();
});

it.each([
  [
    'attempt',
    { kind: 'result-scoped', userId: eventId, attemptId: eventId, eventId },
    '/internal/result',
  ],
  [
    'leaderboard',
    { eventId, userId: eventId, customerId: eventId, merchantId: eventId },
    '/internal/leaderboard',
  ],
])('routes only the authorized manifest %s read', async (route, body, expected) => {
  const path = `/api/quiz/admin/manifest-${route}`;
  const request = (header: string) =>
    new Request(`https://worker.test${path}`, {
      method: 'POST',
      headers: { Authorization: header },
      body: JSON.stringify(body),
    });
  const readers = deps();
  await expect(
    handleManifestArchiveRead(request('Bearer wrong'), path, readers)
  ).rejects.toMatchObject({ status: 403 });
  expect(readers.getShard).not.toHaveBeenCalled();
  const response = await handleManifestArchiveRead(
    request(`Bearer ${secret}`),
    path,
    readers
  );
  expect(await response?.json()).toEqual({ path: expected });
  expect(readers.getShard).toHaveBeenCalledOnce();
});
