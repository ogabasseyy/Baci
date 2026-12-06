import { expect, it, vi } from 'vitest';
import { readManifestAttempt } from './manifest-attempt-reader';

const userId = '11111111-1111-4111-8111-111111111111';
const attemptId = '22222222-2222-4222-8222-222222222222';
function request(secret?: string) {
  return new Request('https://edge.test/api/quiz/admin/manifest-attempt', {
    method: 'POST',
    headers: secret ? { Authorization: `Bearer ${secret}` } : undefined,
    body: JSON.stringify({ kind: 'result', userId, attemptId }),
  });
}
it('requires the coordinator credential and forwards only to the caller-specific result shard', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  const shard = vi.fn(() => ({ fetch }));

  await expect(
    readManifestAttempt(request(), 'secret', 1, shard)
  ).rejects.toMatchObject({ status: 401 });
  expect(shard).not.toHaveBeenCalled();
  await readManifestAttempt(request('secret'), 'secret', 1, shard);
  expect(shard).toHaveBeenCalledWith('attempt-shard:0');
  expect(fetch).toHaveBeenCalledWith('https://shard.internal/internal/result', {
    method: 'POST',
    body: JSON.stringify({
      attemptId,
      callerUserId: userId,
      manifestFallback: true,
    }),
  });
});

it('passes a scoped result event to the private attempt shard', async () => {
  const eventId = '33333333-3333-4333-8333-333333333333';
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  const shard = vi.fn(() => ({ fetch }));
  const scopedRequest = new Request(
    'https://edge.test/api/quiz/admin/manifest-attempt',
    {
      method: 'POST',
      headers: { Authorization: 'Bearer secret' },
      body: JSON.stringify({
        kind: 'result-scoped',
        userId,
        attemptId,
        eventId,
      }),
    }
  );

  await readManifestAttempt(scopedRequest, 'secret', 1, shard);

  expect(shard).toHaveBeenCalledWith('attempt-shard:0');
  expect(fetch).toHaveBeenCalledWith('https://shard.internal/internal/result', {
    method: 'POST',
    body: JSON.stringify({
      attemptId,
      callerUserId: userId,
      manifestFallback: true,
      expectedEventId: eventId,
    }),
  });
});
