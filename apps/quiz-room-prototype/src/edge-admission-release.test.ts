import { describe, expect, it } from 'vitest';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { sha256Hex } from './crypto';
import { purgeAtomicKeyInShard } from './edge-admission-purge';
import {
  finalizeOriginAdmissionInShards,
  releaseOriginAdmissionFromShards,
} from './edge-admission-release';
import {
  claimAtomicKeyInShard,
  type EdgeShardClaimRequest,
} from './edge-shard-claim';
import { admitAcrossShardedEdgeStores } from './edge-sharded-admission';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';
const ADMISSION_ID = '55555555-5555-4555-8555-555555555555';
const REQ_1 = '33333333-3333-4333-8333-333333333333';
const REQ_2 = '44444444-4444-4444-8444-444444444444';
const DEV_1 = 'a'.repeat(64);
const DEV_2 = 'b'.repeat(64);
const EMAIL_1 = 'e'.repeat(64);
const EMAIL_2 = 'f'.repeat(64);
const NOW_MS = Date.parse('2026-12-01T09:00:00.000Z');

function createCluster(options?: {
  failShard?: string;
  badFinalizeJson?: boolean;
}) {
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
      async setAlarm(t: number) {
        target.alarm = t;
      },
    };
  };

  const getCoordinatorStub = (name: string) => ({
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (options?.failShard && name === options.failShard) {
        return new Response('unavailable', { status: 503 });
      }
      const storage = getStorage(name);
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (String(input).includes('/internal/edge-claim-purge')) {
        const res = await purgeAtomicKeyInShard(
          storage,
          body.key,
          body.expectedOwnerId,
          body.readOnly,
          body.installDeletionFenceKey,
          body.fenceNowMs,
          body.requireProvisionalRequestId
        );
        return new Response(JSON.stringify(res), { status: 200 });
      }
      const outcome = await claimAtomicKeyInShard(
        storage,
        body as EdgeShardClaimRequest
      );
      if (options?.badFinalizeJson && body.kind === 'finalize_admission') {
        return new Response('not-json', { status: 200 });
      }
      return new Response(JSON.stringify(outcome), {
        status: outcome.ok ? 200 : outcome.status,
      });
    }) as typeof fetch,
  });

  return { shards, getCoordinatorStub };
}

describe('edge-admission-release & finalizeOriginAdmissionInShards', () => {
  it('finalizes a provisional reservation, extends retention on all shards, and blocks release', async () => {
    const cluster = createCluster();
    await admitAcrossShardedEdgeStores({
      getCoordinatorStub: cluster.getCoordinatorStub,
      eventId: EVENT_ID,
      merchantId: MERCHANT_ID,
      customerId: 'cust-1',
      userId: 'user-1',
      deviceHash: DEV_1,
      normalizedEmailHash: EMAIL_1,
      checkInRequestId: REQ_1,
      provisional: true,
      skipControlStateCheck: true,
      nowMs: NOW_MS,
    });

    // Concurrent edge check-in sees provisional -> 409 QUIZ_ADMISSION_IN_PROGRESS
    await expect(
      admitAcrossShardedEdgeStores({
        getCoordinatorStub: cluster.getCoordinatorStub,
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: DEV_1,
        normalizedEmailHash: EMAIL_1,
        checkInRequestId: REQ_2,
        skipControlStateCheck: true,
        nowMs: NOW_MS + 1_000,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_IN_PROGRESS',
      status: 409,
    });

    // Finalize with wrong checkInRequestId MUST fail closed with 503 (underlying 409)
    await expect(
      finalizeOriginAdmissionInShards({
        getCoordinatorStub: cluster.getCoordinatorStub,
        eventId: EVENT_ID,
        customerId: 'cust-1',
        checkInRequestId: REQ_2,
        admissionId: ADMISSION_ID,
        retentionExpiresAtMs: NOW_MS + 100_000,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_FINALIZE_FAILED',
      status: 409,
    });

    // Finalize extends retention to endsAt + 7d on cust, dev, and email shards
    const farRetention = NOW_MS + 30 * 24 * 60 * 60 * 1000;
    expect(
      await finalizeOriginAdmissionInShards({
        getCoordinatorStub: cluster.getCoordinatorStub,
        eventId: EVENT_ID,
        customerId: 'cust-1',
        checkInRequestId: REQ_1,
        admissionId: ADMISSION_ID,
        retentionExpiresAtMs: farRetention,
      })
    ).toEqual({ finalized: true });

    for (const shard of cluster.shards.values()) {
      expect(shard.alarm).toBeGreaterThanOrEqual(farRetention);
    }

    // Atomic conditional release refuses to delete a finalized admission
    expect(
      await releaseOriginAdmissionFromShards({
        getCoordinatorStub: cluster.getCoordinatorStub,
        eventId: EVENT_ID,
        customerId: 'cust-1',
        checkInRequestId: REQ_1,
      })
    ).toEqual({ released: false });

    const custHash = await sha256Hex(`${EVENT_ID}:cust-1`);
    const custShard = cluster.shards.get(
      `edge-adm-cust:${EVENT_ID}:${custHash.slice(0, 2)}`
    );
    expect(custShard?.map.has(`cust:${EVENT_ID}:cust-1`)).toBe(true);
    expect(
      cluster.shards
        .get(`edge-adm-dev:${EVENT_ID}:aa`)
        ?.map.has(`dev:${EVENT_ID}:${DEV_1}`)
    ).toBe(true);
  });

  it('throws 503 when customer shard or dependent retention extension fails during finalize', async () => {
    const emptyCluster = createCluster();
    await expect(
      finalizeOriginAdmissionInShards({
        getCoordinatorStub: emptyCluster.getCoordinatorStub,
        eventId: EVENT_ID,
        customerId: 'missing-cust',
        checkInRequestId: REQ_1,
        admissionId: ADMISSION_ID,
        retentionExpiresAtMs: NOW_MS + 10_000,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_FINALIZE_FAILED',
      status: 503,
    });

    const devShard = `edge-adm-dev:${EVENT_ID}:aa`;
    const depFailCluster = createCluster();
    await admitAcrossShardedEdgeStores({
      getCoordinatorStub: depFailCluster.getCoordinatorStub,
      eventId: EVENT_ID,
      merchantId: MERCHANT_ID,
      customerId: 'cust-1',
      userId: 'user-1',
      deviceHash: DEV_1,
      checkInRequestId: REQ_1,
      provisional: true,
      skipControlStateCheck: true,
      nowMs: NOW_MS,
    });
    const failingStub = (name: string) => ({
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (name === devShard) return new Response('err', { status: 503 });
        return depFailCluster.getCoordinatorStub(name).fetch(input, init);
      }) as typeof fetch,
    });
    await expect(
      finalizeOriginAdmissionInShards({
        getCoordinatorStub: failingStub,
        eventId: EVENT_ID,
        customerId: 'cust-1',
        checkInRequestId: REQ_1,
        admissionId: ADMISSION_ID,
        retentionExpiresAtMs: NOW_MS + 100_000,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_FINALIZE_FAILED',
      status: 503,
    });
  });

  it('purges stale device/email shards when overwriting an expired provisional reservation', async () => {
    const cluster = createCluster();
    await admitAcrossShardedEdgeStores({
      getCoordinatorStub: cluster.getCoordinatorStub,
      eventId: EVENT_ID,
      merchantId: MERCHANT_ID,
      customerId: 'cust-1',
      userId: 'user-1',
      deviceHash: DEV_1,
      normalizedEmailHash: EMAIL_1,
      checkInRequestId: REQ_1,
      provisional: true,
      skipControlStateCheck: true,
      nowMs: NOW_MS,
    });

    // After 30s provisional TTL, retry on a new device + email overwrites and cleans up old shards
    await admitAcrossShardedEdgeStores({
      getCoordinatorStub: cluster.getCoordinatorStub,
      eventId: EVENT_ID,
      merchantId: MERCHANT_ID,
      customerId: 'cust-1',
      userId: 'user-1',
      deviceHash: DEV_2,
      normalizedEmailHash: EMAIL_2,
      checkInRequestId: REQ_2,
      skipControlStateCheck: true,
      nowMs: NOW_MS + 35_000,
    });

    expect(
      cluster.shards
        .get(`edge-adm-dev:${EVENT_ID}:aa`)
        ?.map.has(`dev:${EVENT_ID}:${DEV_1}`)
    ).toBe(false);
    expect(
      cluster.shards
        .get(`edge-adm-email:${EVENT_ID}:ee`)
        ?.map.has(`email:${EVENT_ID}:${EMAIL_1}`)
    ).toBe(false);
    expect(
      cluster.shards
        .get(`edge-adm-dev:${EVENT_ID}:bb`)
        ?.map.get(`dev:${EVENT_ID}:${DEV_2}`)
    ).toMatchObject({ ownerId: 'cust-1' });
    expect(
      cluster.shards
        .get(`edge-adm-email:${EVENT_ID}:ff`)
        ?.map.get(`email:${EVENT_ID}:${EMAIL_2}`)
    ).toMatchObject({ ownerId: 'cust-1' });
  });
});
