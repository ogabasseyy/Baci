import { expect, it, vi } from 'vitest';
import { readManifestLeaderboard } from './manifest-leaderboard-reader';

const reader = {
  eventId: 'a8400000-0000-4000-8000-000000000001',
  userId: 'a8400000-0000-4000-8000-000000000002',
  customerId: 'a8400000-0000-4000-8000-000000000003',
  merchantId: 'a8400000-0000-4000-8000-000000000004',
};
const secret = 'coordinator-secret';

function request(body: object, authorization?: string) {
  return new Request('https://edge.test/api/quiz/admin/manifest-leaderboard', {
    method: 'POST',
    headers: authorization ? { Authorization: authorization } : undefined,
    body: JSON.stringify(body),
  });
}

it('passes the authenticated reader to their deterministic leaderboard shard', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(Response.json({ status: 'published' }));
  const shard = vi.fn(() => ({ fetch }));

  await readManifestLeaderboard(
    request(reader, `Bearer ${secret}`),
    secret,
    1,
    shard
  );

  expect(shard).toHaveBeenCalledWith(`${reader.eventId}:shard:0`);
  expect(fetch).toHaveBeenCalledWith(
    'https://shard.internal/internal/leaderboard',
    {
      method: 'POST',
      body: JSON.stringify({
        eventId: reader.eventId,
        callerUserId: reader.userId,
        callerCustomerId: reader.customerId,
        callerMerchantId: reader.merchantId,
      }),
    }
  );
});

it('refuses unsigned or malformed requests before contacting a shard', async () => {
  const shard = vi.fn();

  await expect(
    readManifestLeaderboard(request(reader), secret, 1, shard)
  ).rejects.toMatchObject({ status: 401 });
  await expect(
    readManifestLeaderboard(request(reader, 'Bearer invalid'), secret, 1, shard)
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    readManifestLeaderboard(
      request({ ...reader, customerId: 'caller input' }, `Bearer ${secret}`),
      secret,
      1,
      shard
    )
  ).rejects.toMatchObject({ status: 400 });
  expect(shard).not.toHaveBeenCalled();
});
