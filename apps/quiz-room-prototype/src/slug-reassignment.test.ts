import { expect, it } from 'vitest';
import {
  COORD_SECRET,
  createInMemoryCoordinator,
  createInMemoryKv,
  EVENT_ID,
  MERCHANT_ID,
  makeDeps,
  OTHER_MERCHANT_ID,
  snapshotBody,
  TICKET_SECRET,
} from '../test/fixtures/events-kv';
import {
  handleEdgeOffloadRoute,
  resetRawSnapshotCacheForTests,
} from './edge-offload-routes';
import { signAdmissionTicket } from './ticket';

function createAliasScenario() {
  resetRawSnapshotCacheForTests();
  const kv = createInMemoryKv();
  const deps = makeDeps(kv, createInMemoryCoordinator(kv).getCoordinatorStub);
  const now = Date.now();
  const publish = (
    merchantId: string,
    revision: number,
    merchantSlug = 'ogabassey'
  ) => {
    const url = new URL('https://edge.test/api/quiz/admin/events-snapshot');
    return handleEdgeOffloadRoute(
      new Request(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          ...snapshotBody(revision, merchantId),
          merchantSlug,
          merchantId,
        }),
      }),
      url,
      deps
    );
  };
  const read = async (merchantId: string, query = 'merchantSlug=ogabassey') => {
    const ticket = await signAdmissionTicket(
      {
        userId: 'user',
        customerId: 'customer',
        merchantId,
        eventId: EVENT_ID,
        roomId: 'room-0001',
        deviceHash: 'd'.repeat(64),
        leaderboardUsername: 'Player',
        expiresAtMs: now + 60000,
      },
      TICKET_SECRET
    );
    const url = new URL(`https://edge.test/api/quiz/events?${query}`);
    return handleEdgeOffloadRoute(
      new Request(url, { headers: { 'X-Baci-Quiz-Ticket': ticket } }),
      url,
      deps
    );
  };
  return { publish, read, now, kv };
}

it('serves the new slug owner and refuses an earlier owner after delayed publication', async () => {
  const { publish, read, now } = createAliasScenario();
  expect((await publish(MERCHANT_ID, now - 2000))?.status).toBe(200);
  expect((await publish(OTHER_MERCHANT_ID, now - 1000))?.status).toBe(200);
  await expect(publish(MERCHANT_ID, now - 2000)).rejects.toMatchObject({
    code: 'QUIZ_SNAPSHOT_MIRROR_FAILED',
  });
  expect(await (await read(OTHER_MERCHANT_ID))?.json()).toMatchObject({
    events: [{ title: OTHER_MERCHANT_ID }],
  });
  await expect(read(MERCHANT_ID)).rejects.toMatchObject({ status: 403 });
  await expect(
    read(MERCHANT_ID, 'merchantId=88888888-8888-4888-8888-888888888888')
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    read(OTHER_MERCHANT_ID, 'merchantSlug=never-existed')
  ).rejects.toMatchObject({ status: 403 });
  expect((await publish(OTHER_MERCHANT_ID, now, 'renamed'))?.status).toBe(200);
  await expect(read(OTHER_MERCHANT_ID)).rejects.toMatchObject({ status: 403 });
  expect((await read(OTHER_MERCHANT_ID, 'merchantSlug=renamed'))?.status).toBe(
    200
  );
});

it.each([
  -1000, 1000,
])('keeps an alias revision skew of %i out of the public schedule', async (skew) => {
  const { publish, read, now, kv } = createAliasScenario();
  const revision = now - 3000;
  expect((await publish(MERCHANT_ID, revision))?.status).toBe(200);
  const slugKey = 'events-snapshot:slug:ogabassey';
  const original = kv.store.get(slugKey);
  if (!original) throw new Error('missing test alias');
  kv.store.set(
    slugKey,
    JSON.stringify({
      ...JSON.parse(original),
      sourceUpdatedAtMs: revision + skew,
    })
  );
  const response = await read(MERCHANT_ID);
  expect(response?.status).toBe(503);
  expect(response?.headers.get('Cache-Control')).toBe('no-store');
  expect(response?.headers.get('Retry-After')).toBe('60');
  expect(await response?.json()).toMatchObject({
    code: 'QUIZ_SNAPSHOT_REVISION_MISMATCH',
  });
  kv.store.set(slugKey, original);
  resetRawSnapshotCacheForTests();
  expect((await read(MERCHANT_ID))?.status).toBe(200);
});
