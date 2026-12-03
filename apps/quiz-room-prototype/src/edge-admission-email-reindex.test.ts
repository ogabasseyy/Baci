import { describe, expect, it } from 'vitest';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { sha256Hex } from './crypto';
import {
  consumeAttestationTokenInShard,
  reindexCustomerEmailInShards,
} from './edge-admission-email-reindex';
import { purgeAtomicKeyInShard } from './edge-admission-purge';
import {
  claimAtomicKeyInShard,
  type EdgeShardClaimRequest,
} from './edge-shard-claim';

function makeShardCluster() {
  const shards = new Map<string, Map<string, unknown>>();
  const getStorage = (name: string): CoordinatorEdgeStorageLike => {
    let map = shards.get(name);
    if (!map) {
      map = new Map();
      shards.set(name, map);
    }
    const ops = {
      get: async <T>(k: string) => map.get(k) as T | undefined,
      put: async (k: string, v: unknown) => {
        map.set(k, v);
      },
      delete: async (k: string) => map.delete(k),
    };
    return {
      ...ops,
      transaction: (fn) => fn(ops),
      getAlarm: async () => null,
      setAlarm: async () => {},
    };
  };
  const getCoordinatorStub = (name: string) => ({
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? '{}'));
      const storage = getStorage(name);
      if (url.endsWith('/internal/edge-claim-purge')) {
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
      return new Response(JSON.stringify(outcome), {
        status: outcome.ok ? 200 : outcome.status,
      });
    }) as typeof fetch,
  });
  return { shards, getStorage, getCoordinatorStub };
}

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const DEV_HASH = 'd'.repeat(64);
const EMAIL_A = 'a'.repeat(64);
const EMAIL_B = 'b'.repeat(64);
const TOKEN_HASH = 'c'.repeat(64);

describe('edge-admission-email-reindex', () => {
  it('stages provisional email claim and rolls it back cleanly when PATCH loses CAS', async () => {
    const { shards, getCoordinatorStub } = makeShardCluster();
    // Seed a committed admission for cust-1 on custShard.
    const { sha256Hex } = await import('./crypto');
    const custHash = await sha256Hex(`${EVENT_ID}:cust-1`);
    const custShardName = `edge-adm-cust:${EVENT_ID}:${custHash.slice(0, 2)}`;
    shards.set(
      custShardName,
      new Map([
        [
          `cust:${EVENT_ID}:cust-1`,
          {
            admissionId: 'adm-1',
            customerId: 'cust-1',
            userId: 'user-1',
            deviceHash: 'a'.repeat(64),
            normalizedEmailHash: 'd'.repeat(64),
            checkInRequestId: 'req-1',
            admittedAtMs: 1_000,
            provisional: false,
          },
        ],
      ])
    );

    // Phase 1: stageOnly claims EMAIL_B with full event retention (fail-closed)
    // without mutating custShard.
    const retentionExpiresAtMs = Date.now() + 86_400_000;
    const staged = await reindexCustomerEmailInShards({
      getCoordinatorStub,
      eventId: EVENT_ID,
      customerId: 'cust-1',
      normalizedEmailHash: EMAIL_B,
      fenceRevisionId: 'rev-1',
      stageOnly: true,
      retentionExpiresAtMs,
    });
    expect(staged).toEqual({ updated: false });
    const emailShardName = `edge-adm-email:${EVENT_ID}:${EMAIL_B.slice(0, 2)}`;
    expect(
      shards.get(emailShardName)?.get(`email:${EVENT_ID}:${EMAIL_B}`)
    ).toMatchObject({
      ownerId: 'cust-1',
      checkInRequestId: 'email-reindex:rev-1',
      provisionalExpiresAtMs: retentionExpiresAtMs,
    });
    // Immediately after staging (before rollback), EMAIL_B is tracked for
    // privacy purge yet already excluded from active finalizer promotion targets.
    expect(
      shards.get(custShardName)?.get(`cust:${EVENT_ID}:cust-1`)
    ).toMatchObject({
      normalizedEmailHashes: expect.arrayContaining([EMAIL_B]),
      staleEmailHashes: [EMAIL_B],
    });

    // Phase 2B: rollback removes both email_fence and provisional EMAIL_B claim.
    await reindexCustomerEmailInShards({
      getCoordinatorStub,
      eventId: EVENT_ID,
      customerId: 'cust-1',
      normalizedEmailHash: EMAIL_B,
      rollbackFenceRevisionId: 'rev-1',
      retentionExpiresAtMs: Date.now() + 60_000,
    });
    expect(
      shards.get(emailShardName)?.has(`email:${EVENT_ID}:${EMAIL_B}`)
    ).toBe(false);
    expect(
      shards.get(custShardName)?.has(`email_fence:${EVENT_ID}:cust-1`)
    ).toBe(false);
    // Rolled-back staged email is marked stale so retries do not reclaim it,
    // while remaining in normalizedEmailHashes for privacy purge discoverability.
    expect(
      shards.get(custShardName)?.get(`cust:${EVENT_ID}:cust-1`)
    ).toMatchObject({
      staleEmailHashes: [EMAIL_B],
    });
  });

  it('records App Check token consumption once and rejects replay with 403', async () => {
    const { getCoordinatorStub } = makeShardCluster();
    await expect(
      consumeAttestationTokenInShard({
        getCoordinatorStub,
        tokenHash: TOKEN_HASH,
        tokenIssuedAtMs: 1_700_000_000_000,
        nowMs: 1_700_000_001_000,
      })
    ).resolves.toEqual({ consumed: true });

    await expect(
      consumeAttestationTokenInShard({
        getCoordinatorStub,
        tokenHash: TOKEN_HASH,
        tokenIssuedAtMs: 1_700_000_000_000,
        nowMs: 1_700_000_002_000,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_APP_ATTESTATION_REQUIRED',
      status: 403,
    });
  });

  it('rolls back a committed staged email owner when the claim response is lost', async () => {
    const { shards, getCoordinatorStub } = makeShardCluster();
    const custHash = await sha256Hex(`${EVENT_ID}:cust-1`);
    const custShardName = `edge-adm-cust:${EVENT_ID}:${custHash.slice(0, 2)}`;
    const emailShardName = `edge-adm-email:${EVENT_ID}:${EMAIL_B.slice(0, 2)}`;
    const custMap = new Map<string, unknown>();
    custMap.set(`cust:${EVENT_ID}:cust-1`, {
      admissionId: '22222222-2222-4222-8222-222222222222',
      customerId: 'cust-1',
      userId: 'user-1',
      deviceHash: DEV_HASH,
      normalizedEmailHash: EMAIL_A,
      checkInRequestId: '33333333-3333-4333-8333-333333333333',
      admittedAtMs: Date.now() - 10_000,
    });
    shards.set(custShardName, custMap);

    let droppedOnce = false;
    const lossyStub = (name: string) => ({
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const res = await getCoordinatorStub(name).fetch(input, init);
        const url = String(input);
        if (
          !droppedOnce &&
          name === emailShardName &&
          url.endsWith('/internal/edge-claim')
        ) {
          droppedOnce = true;
          // Owner claim already committed in storage; simulate lost response.
          return new Response('gateway timeout', { status: 504 });
        }
        return res;
      },
    });

    await expect(
      reindexCustomerEmailInShards({
        getCoordinatorStub: lossyStub,
        eventId: EVENT_ID,
        customerId: 'cust-1',
        normalizedEmailHash: EMAIL_B,
        stageOnly: true,
        fenceRevisionId: 'rev-lost',
        retentionExpiresAtMs: Date.now() + 7 * 24 * 60 * 60 * 1000,
      })
    ).rejects.toThrow();

    expect(
      shards.get(emailShardName)?.has(`email:${EVENT_ID}:${EMAIL_B}`)
    ).toBe(false);
  });
});
