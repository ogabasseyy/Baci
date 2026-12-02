import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QuizControlStateSnapshot } from './contracts';
import {
  deterministicUuidFromHex,
  invalidateEdgeControlStateCache,
  postShardClaim,
  readCachedControlState,
  resetEdgeControlStateCacheForTests,
} from './edge-control-state-cache';

const SNAP: QuizControlStateSnapshot = {
  version: 1,
  updatedAtMs: 1_000,
  cancelledEvents: {},
  blockedAttemptIds: [],
  blockedCustomerKeys: [],
  revokedTesterKeys: [],
  disqualifiedAttemptIds: [],
  suppressedAttemptIds: [],
  deletedCustomerIds: [],
  publishedEvents: {},
};

describe('edge-control-state-cache', () => {
  afterEach(() => {
    resetEdgeControlStateCacheForTests();
  });

  it('caches control state within 5s TTL, refreshes after expiry, and invalidates on demand', async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify(SNAP), { status: 200 })
    );
    const stub = () => ({ fetch: fetchMock as unknown as typeof fetch });

    await readCachedControlState(stub, 'evt-1', 1_000);
    await readCachedControlState(stub, 'evt-1', 4_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await readCachedControlState(stub, 'evt-1', 6_500);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    invalidateEdgeControlStateCache('evt-1');
    await readCachedControlState(stub, 'evt-1', 7_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('fails closed with 503 when control state is unavailable and bounds cache size to 64', async () => {
    const failStub = () => ({
      fetch: (async () =>
        new Response('err', { status: 503 })) as unknown as typeof fetch,
    });
    await expect(
      readCachedControlState(failStub, 'evt-fail', 1_000)
    ).rejects.toMatchObject({
      code: 'QUIZ_CONTROL_STATE_UNAVAILABLE',
      status: 503,
    });

    // Malformed 200 JSON (e.g. `{}`) MUST fail closed with 503 and not be cached
    const badJsonStub = () => ({
      fetch: (async () =>
        new Response('{}', { status: 200 })) as unknown as typeof fetch,
    });
    await expect(
      readCachedControlState(badJsonStub, 'evt-bad', 1_000)
    ).rejects.toMatchObject({
      code: 'QUIZ_CONTROL_STATE_UNAVAILABLE',
      status: 503,
    });

    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify(SNAP), { status: 200 })
    );
    const stub = () => ({ fetch: fetchMock as unknown as typeof fetch });
    for (let i = 0; i < 65; i += 1) {
      await readCachedControlState(stub, `evt-${i}`, 10_000);
    }
    expect(fetchMock).toHaveBeenCalledTimes(65);
    // evt-0 was evicted when evt-64 was inserted, so reading evt-0 refetches
    await readCachedControlState(stub, 'evt-0', 10_500);
    expect(fetchMock).toHaveBeenCalledTimes(66);
  });

  it('formats deterministic UUIDv5-like IDs and surfaces shard claim errors', async () => {
    expect(deterministicUuidFromHex('a'.repeat(64))).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    const errStub = () => ({
      fetch: (async () =>
        new Response(
          JSON.stringify({ code: 'QUIZ_DEVICE_LIMIT_REACHED', error: 'taken' }),
          { status: 409 }
        )) as unknown as typeof fetch,
    });
    await expect(
      postShardClaim(errStub, 'shard-a', {
        kind: 'unique_owner',
        key: 'dev:1',
        ownerId: 'c1',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
      })
    ).rejects.toMatchObject({ code: 'QUIZ_DEVICE_LIMIT_REACHED', status: 409 });
  });
});
