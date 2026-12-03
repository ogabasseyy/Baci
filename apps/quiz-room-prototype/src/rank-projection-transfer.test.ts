import { expect, it, vi } from 'vitest';
import type { RankProjectionNamespace } from './published-rank-projection';
import { renewRankReplicaLanes } from './rank-projection-transfer';

it('renews fixed lanes in bounded chunks with just the event ID', async () => {
  const fetch = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(null, { status: 200 })
  );
  const idFromName = vi.fn((id: string) => id);
  const namespace = {
    idFromName,
    get: () => ({ fetch }),
  } as unknown as RankProjectionNamespace;
  expect(await renewRankReplicaLanes(namespace, 'event', 0)).toBe(32);
  expect(fetch).toHaveBeenCalledTimes(32);
  expect(fetch).toHaveBeenNthCalledWith(
    1,
    'https://projection.internal/internal/renew',
    {
      method: 'POST',
      body: '{"eventId":"event"}',
    }
  );
  expect(idFromName).toHaveBeenNthCalledWith(
    16,
    JSON.stringify(['rank-manifest', 'event', 15])
  );
  expect(idFromName).toHaveBeenNthCalledWith(
    17,
    JSON.stringify(['rank-part', 'event', 0])
  );
  fetch.mockClear();
  expect(await renewRankReplicaLanes(namespace, 'event', 128)).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(16);
});
