import { afterEach, describe, expect, it } from 'vitest';
import type { QuizControlStateSnapshot } from './contracts';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import {
  claimAtomicKeyInShard,
  type EdgeShardClaimRequest,
  purgeAtomicKeyInShard,
} from './edge-admission-store';
import {
  admitAcrossShardedEdgeStores,
  purgeDeletedCustomersFromAdmissionShards,
  resetEdgeControlStateCacheForTests,
} from './edge-sharded-admission';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';
const REQ_1 = '33333333-3333-4333-8333-333333333333';
const REQ_2 = '44444444-4444-4444-8444-444444444444';
const NOW_MS = Date.parse('2026-12-01T09:00:00.000Z');

function createShardCluster(controlStateResponse: () => Promise<Response>) {
  const shards = new Map<
    string,
    { map: Map<string, unknown>; alarm: number | null }
  >();
  const getStorage = (name: string): CoordinatorEdgeStorageLike => {
    let entry = shards.get(name);
    if (!entry) {
      entry = { map: new Map(), alarm: null };
      shards.set(name, entry);
    }
    const target = entry;
    const ops = {
      async get<T>(key: string) {
        return target.map.get(key) as T | undefined;
      },
      async put(key: string, value: unknown) {
        target.map.set(key, value);
      },
      async delete(key: string) {
        return target.map.delete(key);
      },
    };
    return {
      ...ops,
      transaction: (fn) => fn(ops),
      async getAlarm() {
        return target.alarm;
      },
      async setAlarm(scheduledTime: number) {
        target.alarm = scheduledTime;
      },
    };
  };

  const getCoordinatorStub = (name: string) => ({
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      if (urlStr.includes('/internal/control-state')) {
        return controlStateResponse();
      }
      const storage = getStorage(name);
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (urlStr.includes('/internal/edge-claim-purge')) {
        const res = await purgeAtomicKeyInShard(
          storage,
          body.key,
          body.expectedOwnerId,
          body.readOnly,
          body.installDeletionFenceKey,
          body.fenceNowMs
        );
        return new Response(JSON.stringify(res), { status: 200 });
      }
      if (urlStr.includes('/internal/edge-claim')) {
        const outcome = await claimAtomicKeyInShard(
          storage,
          body as EdgeShardClaimRequest
        );
        return new Response(
          JSON.stringify(
            outcome.ok ? outcome : { code: outcome.code, error: outcome.error }
          ),
          { status: outcome.ok ? 200 : outcome.status }
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch,
  });

  return { shards, getCoordinatorStub };
}

const OK_CONTROL: QuizControlStateSnapshot = {
  version: 1,
  updatedAtMs: NOW_MS,
  cancelledEvents: {},
  blockedAttemptIds: [],
  blockedCustomerKeys: [],
  revokedTesterKeys: [],
  disqualifiedAttemptIds: [],
  suppressedAttemptIds: [],
  deletedCustomerIds: [],
  publishedEvents: {},
};

describe('admitAcrossShardedEdgeStores & privacy purge', () => {
  afterEach(() => {
    resetEdgeControlStateCacheForTests();
  });

  it('fails closed with 503 when control-state returns 404, 500, or throws', async () => {
    const cluster404 = createShardCluster(
      async () => new Response('not found', { status: 404 })
    );
    await expect(
      admitAcrossShardedEdgeStores({
        getCoordinatorStub: cluster404.getCoordinatorStub,
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'a'.repeat(64),
        checkInRequestId: REQ_1,
        nowMs: NOW_MS,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_CONTROL_STATE_UNAVAILABLE',
      status: 503,
    });

    const clusterThrow = createShardCluster(async () => {
      throw new Error('DO unreachable');
    });
    await expect(
      admitAcrossShardedEdgeStores({
        getCoordinatorStub: clusterThrow.getCoordinatorStub,
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'a'.repeat(64),
        checkInRequestId: REQ_1,
        nowMs: NOW_MS,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_CONTROL_STATE_UNAVAILABLE',
      status: 503,
    });
  });

  it('enforces cross-account device/email caps, customer device binding, retention alarms, and privacy purge', async () => {
    const cluster = createShardCluster(
      async () => new Response(JSON.stringify(OK_CONTROL), { status: 200 })
    );

    const first = await admitAcrossShardedEdgeStores({
      getCoordinatorStub: cluster.getCoordinatorStub,
      eventId: EVENT_ID,
      merchantId: MERCHANT_ID,
      customerId: 'cust-1',
      userId: 'user-1',
      deviceHash: 'd'.repeat(64),
      normalizedEmailHash: 'e'.repeat(64),
      checkInRequestId: REQ_1,
      nowMs: NOW_MS,
    });
    expect(first.reused).toBe(false);
    // All 3 shard DOs have a retention alarm scheduled
    for (const shard of cluster.shards.values()) {
      expect(shard.alarm).toBeGreaterThan(NOW_MS);
    }

    // Same customer, same device -> reused
    const retry = await admitAcrossShardedEdgeStores({
      getCoordinatorStub: cluster.getCoordinatorStub,
      eventId: EVENT_ID,
      merchantId: MERCHANT_ID,
      customerId: 'cust-1',
      userId: 'user-1',
      deviceHash: 'd'.repeat(64),
      normalizedEmailHash: 'e'.repeat(64),
      checkInRequestId: REQ_2,
      nowMs: NOW_MS + 1_000,
    });
    expect(retry).toEqual({ admissionId: first.admissionId, reused: true });

    // Same customer, different device -> 409 device binding conflict AND rolls back device fff...
    await expect(
      admitAcrossShardedEdgeStores({
        getCoordinatorStub: cluster.getCoordinatorStub,
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'f'.repeat(64),
        normalizedEmailHash: 'e'.repeat(64),
        checkInRequestId: REQ_2,
        nowMs: NOW_MS + 1_000,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_DEVICE_BINDING_CONFLICT',
      status: 409,
    });

    // Rolled-back device fff... is still free for its legitimate owner (cust-legit)
    const farFutureRetention = NOW_MS + 30 * 24 * 60 * 60 * 1000;
    const legit = await admitAcrossShardedEdgeStores({
      getCoordinatorStub: cluster.getCoordinatorStub,
      eventId: EVENT_ID,
      merchantId: MERCHANT_ID,
      customerId: 'cust-legit',
      userId: 'user-legit',
      deviceHash: 'f'.repeat(64),
      checkInRequestId: REQ_2,
      retentionExpiresAtMs: farFutureRetention,
      nowMs: NOW_MS + 1_000,
    });
    expect(legit.reused).toBe(false);
    const devFShard = cluster.shards.get(`edge-adm-dev:${EVENT_ID}:ff`);
    expect(devFShard?.alarm).toBeGreaterThanOrEqual(farFutureRetention);

    // Different customer, same device -> 409 device limit
    await expect(
      admitAcrossShardedEdgeStores({
        getCoordinatorStub: cluster.getCoordinatorStub,
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-2',
        userId: 'user-2',
        deviceHash: 'd'.repeat(64),
        checkInRequestId: REQ_2,
        nowMs: NOW_MS + 1_000,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_DEVICE_LIMIT_REACHED',
      status: 409,
    });

    // Different customer, different device, same email -> 409 email alias limit
    await expect(
      admitAcrossShardedEdgeStores({
        getCoordinatorStub: cluster.getCoordinatorStub,
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-3',
        userId: 'user-3',
        deviceHash: '9'.repeat(64),
        normalizedEmailHash: 'e'.repeat(64),
        checkInRequestId: REQ_2,
        nowMs: NOW_MS + 1_000,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
      status: 409,
    });

    // Privacy purge deletes customer, device, and email shard entries and fences re-admission
    await purgeDeletedCustomersFromAdmissionShards({
      getCoordinatorStub: cluster.getCoordinatorStub,
      eventId: EVENT_ID,
      deletedCustomerIds: ['cust-1'],
    });
    for (const shard of cluster.shards.values()) {
      expect(shard.map.has(`cust:${EVENT_ID}:cust-1`)).toBe(false);
      expect(shard.map.has(`dev:${EVENT_ID}:${'d'.repeat(64)}`)).toBe(false);
      expect(shard.map.has(`email:${EVENT_ID}:${'e'.repeat(64)}`)).toBe(false);
    }

    // Even with a stale pre-deletion control-state snapshot, the durable deletion fence
    // rejects cust-1 atomically and rolls back any freshly reserved device/email keys.
    await expect(
      admitAcrossShardedEdgeStores({
        getCoordinatorStub: cluster.getCoordinatorStub,
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'd'.repeat(64),
        normalizedEmailHash: 'e'.repeat(64),
        checkInRequestId: REQ_2,
        nowMs: NOW_MS + 2_000,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_CUSTOMER_DELETED',
      status: 403,
    });
    for (const shard of cluster.shards.values()) {
      expect(shard.map.has(`dev:${EVENT_ID}:${'d'.repeat(64)}`)).toBe(false);
      expect(shard.map.has(`email:${EVENT_ID}:${'e'.repeat(64)}`)).toBe(false);
    }
  });
});
