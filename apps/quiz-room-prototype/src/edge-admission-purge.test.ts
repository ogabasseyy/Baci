import { describe, expect, it } from 'vitest';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { sha256Hex } from './crypto';
import {
  computePepperedDeviceHash,
  purgeAtomicKeyInShard,
  purgeDeletedCustomersFromAdmissionShards,
  rollbackShardOwner,
} from './edge-admission-purge';
import {
  readCommittedCustomerAdmissionWithRetry,
  releaseOriginAdmissionFromShards,
} from './edge-admission-release';
import {
  claimAtomicKeyInShard,
  type EdgeShardClaimRequest,
} from './edge-shard-claim';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const DEV_HASH = 'd'.repeat(64);
const EMAIL_HASH = 'e'.repeat(64);
const REQ_ID = '66666666-6666-4666-8666-666666666666';

function makeStorage(
  initial: Record<string, unknown> = {},
  options: { failSetAlarm?: boolean } = {}
): {
  storage: CoordinatorEdgeStorageLike;
  map: Map<string, unknown>;
} {
  const map = new Map<string, unknown>(Object.entries(initial));
  const ops = {
    async get<T>(k: string) {
      return map.get(k) as T | undefined;
    },
    async put(k: string, v: unknown) {
      map.set(k, v);
    },
    async delete(k: string) {
      return map.delete(k);
    },
  };
  return {
    map,
    storage: {
      ...ops,
      transaction: (fn) => fn(ops),
      async getAlarm() {
        return null;
      },
      async setAlarm() {
        if (options.failSetAlarm) throw new Error('alarm quota exceeded');
      },
    },
  };
}

describe('edge-admission-purge', () => {
  it('installs deletion fence first and retains customer metadata on dependent purge failure until retry succeeds', async () => {
    const custHash = await sha256Hex(`${EVENT_ID}:cust-1`);
    const custShard = `edge-adm-cust:${EVENT_ID}:${custHash.slice(0, 2)}`;
    const devShard = `edge-adm-dev:${EVENT_ID}:${DEV_HASH.slice(0, 2)}`;
    const emailShard = `edge-adm-email:${EVENT_ID}:${EMAIL_HASH.slice(0, 2)}`;

    const stores = new Map([
      [
        custShard,
        makeStorage({
          [`cust:${EVENT_ID}:cust-1`]: {
            deviceHash: DEV_HASH,
            normalizedEmailHash: EMAIL_HASH,
          },
        }),
      ],
      [
        devShard,
        makeStorage({
          [`dev:${EVENT_ID}:${DEV_HASH}`]: {
            ownerId: 'cust-1',
            checkInRequestId: REQ_ID,
            provisionalExpiresAtMs: 99_999,
          },
        }),
      ],
      [
        emailShard,
        makeStorage({ [`email:${EVENT_ID}:${EMAIL_HASH}`]: 'cust-1' }),
      ],
    ]);

    let failDevOnce = true;
    const getCoordinatorStub = (name: string) => ({
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (name === devShard && failDevOnce) {
          failDevOnce = false;
          return new Response('unavailable', { status: 503 });
        }
        const entry = stores.get(name);
        if (!entry) return new Response('not found', { status: 404 });
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (String(input).includes('/internal/edge-claim-purge')) {
          const res = await purgeAtomicKeyInShard(
            entry.storage,
            body.key,
            body.expectedOwnerId,
            body.readOnly,
            body.installDeletionFenceKey,
            body.fenceNowMs
          );
          return new Response(JSON.stringify(res), { status: 200 });
        }
        const res = await claimAtomicKeyInShard(
          entry.storage,
          body as EdgeShardClaimRequest
        );
        return new Response(JSON.stringify(res), {
          status: res.ok ? 200 : res.status,
        });
      }) as typeof fetch,
    });

    await expect(
      purgeDeletedCustomersFromAdmissionShards({
        getCoordinatorStub,
        eventId: EVENT_ID,
        deletedCustomerIds: ['cust-1'],
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_PRIVACY_PURGE_FAILED',
      status: 503,
    });
    expect(
      stores.get(custShard)?.map.has(`deleted_cust:${EVENT_ID}:cust-1`)
    ).toBe(true);
    expect(stores.get(custShard)?.map.has(`cust:${EVENT_ID}:cust-1`)).toBe(
      true
    );

    await purgeDeletedCustomersFromAdmissionShards({
      getCoordinatorStub,
      eventId: EVENT_ID,
      deletedCustomerIds: ['cust-1'],
    });
    expect(stores.get(custShard)?.map.has(`cust:${EVENT_ID}:cust-1`)).toBe(
      false
    );
    expect(
      stores.get(custShard)?.map.has(`deleted_cust:${EVENT_ID}:cust-1`)
    ).toBe(true);
    expect(stores.get(devShard)?.map.size).toBe(0);
    expect(stores.get(emailShard)?.map.size).toBe(0);
  });

  it('undoes a newly created shard claim when retention alarm scheduling fails', async () => {
    const { storage, map } = makeStorage({}, { failSetAlarm: true });
    await expect(
      claimAtomicKeyInShard(storage, {
        kind: 'unique_owner',
        key: `dev:${EVENT_ID}:${DEV_HASH}`,
        ownerId: 'cust-1',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'conflict',
      })
    ).rejects.toThrow('alarm quota exceeded');
    expect(map.has(`dev:${EVENT_ID}:${DEV_HASH}`)).toBe(false);
  });

  it('retries readCommittedCustomerAdmissionWithRetry and throws 503 after 3 failures', async () => {
    let calls = 0;
    const prev = await readCommittedCustomerAdmissionWithRetry(
      () => ({
        fetch: (async () => {
          calls += 1;
          if (calls < 2) return new Response('err', { status: 503 });
          return new Response(
            JSON.stringify({
              deleted: false,
              previous: { deviceHash: DEV_HASH },
            }),
            { status: 200 }
          );
        }) as unknown as typeof fetch,
      }),
      'cust-shard',
      'cust:k'
    );
    expect(calls).toBe(2);
    expect(prev).toEqual({ deviceHash: DEV_HASH });

    await expect(
      readCommittedCustomerAdmissionWithRetry(
        () => ({
          fetch: (async () =>
            new Response('err', { status: 503 })) as unknown as typeof fetch,
        }),
        'cust-shard',
        'cust:k'
      )
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_ROLLBACK_FAILED',
      status: 503,
    });
  });

  it('releases provisional origin-reserved shards only when checkInRequestId matches', async () => {
    const custHash = await sha256Hex(`${EVENT_ID}:cust-1`);
    const custShard = `edge-adm-cust:${EVENT_ID}:${custHash.slice(0, 2)}`;
    const devShard = `edge-adm-dev:${EVENT_ID}:${DEV_HASH.slice(0, 2)}`;
    const stores = new Map([
      [
        custShard,
        makeStorage({
          [`cust:${EVENT_ID}:cust-1`]: {
            deviceHash: DEV_HASH,
            checkInRequestId: REQ_ID,
            provisional: true,
          },
        }),
      ],
      [
        devShard,
        makeStorage({
          [`dev:${EVENT_ID}:${DEV_HASH}`]: {
            ownerId: 'cust-1',
            checkInRequestId: REQ_ID,
            provisionalExpiresAtMs: 99_999,
          },
        }),
      ],
    ]);
    const getCoordinatorStub = (name: string) => ({
      fetch: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const entry = stores.get(name);
        if (!entry) return new Response('not found', { status: 404 });
        const body = JSON.parse(String(init?.body ?? '{}'));
        const res = await purgeAtomicKeyInShard(
          entry.storage,
          body.key,
          body.expectedOwnerId,
          body.readOnly,
          body.installDeletionFenceKey,
          body.fenceNowMs,
          body.requireProvisionalRequestId
        );
        return new Response(JSON.stringify(res), { status: 200 });
      }) as typeof fetch,
    });

    expect(
      await releaseOriginAdmissionFromShards({
        getCoordinatorStub,
        eventId: EVENT_ID,
        customerId: 'cust-1',
        checkInRequestId: '77777777-7777-4777-8777-777777777777',
      })
    ).toEqual({ released: false });
    expect(stores.get(devShard)?.map.size).toBe(1);

    expect(
      await releaseOriginAdmissionFromShards({
        getCoordinatorStub,
        eventId: EVENT_ID,
        customerId: 'cust-1',
        checkInRequestId: REQ_ID,
      })
    ).toEqual({ released: true });
    expect(stores.get(custShard)?.map.has(`cust:${EVENT_ID}:cust-1`)).toBe(
      false
    );
    expect(stores.get(devShard)?.map.size).toBe(0);
  });

  it('retries rollbackShardOwner and computes 64-char hex HMAC for native:<lowercase>', async () => {
    let calls = 0;
    await rollbackShardOwner(
      () => ({
        fetch: (async () => {
          calls += 1;
          return new Response(JSON.stringify({ deleted: true }), {
            status: calls < 2 ? 500 : 200,
          });
        }) as unknown as typeof fetch,
      }),
      'shard-1',
      'dev:k',
      'cust-1'
    );
    expect(calls).toBe(2);

    const h1 = await computePepperedDeviceHash('A'.repeat(64), 'pepper-32!!');
    const h2 = await computePepperedDeviceHash('a'.repeat(64), 'pepper-32!!');
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
  });
});
