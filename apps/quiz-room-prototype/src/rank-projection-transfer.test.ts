import { expect, it, vi } from 'vitest';
import type { RankProjectionNamespace } from './published-rank-projection';
import {
  EXPIRED_RANK_LANE,
  renewRankReplicaLanes,
} from './rank-projection-transfer';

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
  const components = Array.from({ length: 128 }, (_, index) => index);
  expect(await renewRankReplicaLanes(namespace, 'event', 0, components)).toBe(
    32
  );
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
  expect(
    await renewRankReplicaLanes(namespace, 'event', 128, components)
  ).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(16);
});

it('renews only committed lanes and lets a missing lane win over a transport failure', async () => {
  const idFromName = vi.fn(
    (name: string): DurableObjectId => ({
      name,
      toString: () => name,
      equals: (other) => other.name === name,
    })
  );
  const namespace = {
    idFromName,
    get: (id: DurableObjectId) => ({
      fetch: async () => {
        if (id.name === JSON.stringify(['rank-manifest', 'event', 0]))
          throw new Error('network');
        const status =
          id.name === JSON.stringify(['rank-manifest', 'event', 1]) ? 409 : 200;
        return new Response(null, { status });
      },
    }),
  } satisfies RankProjectionNamespace;
  expect(await renewRankReplicaLanes(namespace, 'event', 0, [12, 31])).toBe(
    EXPIRED_RANK_LANE
  );
  expect(idFromName).toHaveBeenCalledTimes(18);
  expect(idFromName).toHaveBeenCalledWith(
    JSON.stringify(['rank-part', 'event', 12])
  );
  expect(idFromName).toHaveBeenCalledWith(
    JSON.stringify(['rank-part', 'event', 31])
  );
});
