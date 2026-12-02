import { describe, expect, it } from 'vitest';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { sha256Hex } from './crypto';
import {
  computePepperedDeviceHash,
  purgeAtomicKeyInShard,
  purgeDeletedCustomersFromAdmissionShards,
  rollbackShardOwner,
} from './edge-admission-purge';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const DEV_HASH = 'd'.repeat(64);
const EMAIL_HASH = 'e'.repeat(64);

function makeStorage(initial: Record<string, unknown> = {}): {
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
      async setAlarm() {},
    },
  };
}

describe('edge-admission-purge', () => {
  it('retains customer metadata on dependent purge failure so retry cleans up all shards', async () => {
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
      [devShard, makeStorage({ [`dev:${EVENT_ID}:${DEV_HASH}`]: 'cust-1' })],
      [
        emailShard,
        makeStorage({ [`email:${EVENT_ID}:${EMAIL_HASH}`]: 'cust-1' }),
      ],
    ]);

    let failDevOnce = true;
    const getCoordinatorStub = (name: string) => ({
      fetch: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (name === devShard && failDevOnce) {
          failDevOnce = false;
          return new Response('unavailable', { status: 503 });
        }
        const entry = stores.get(name);
        if (!entry) return new Response('not found', { status: 404 });
        const body = JSON.parse(String(init?.body ?? '{}'));
        const res = await purgeAtomicKeyInShard(
          entry.storage,
          body.key,
          body.expectedOwnerId,
          body.readOnly
        );
        return new Response(JSON.stringify(res), { status: 200 });
      }) as typeof fetch,
    });

    // First attempt fails on device shard -> customer record MUST remain intact!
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
    expect(stores.get(custShard)?.map.has(`cust:${EVENT_ID}:cust-1`)).toBe(
      true
    );
    expect(stores.get(devShard)?.map.has(`dev:${EVENT_ID}:${DEV_HASH}`)).toBe(
      true
    );

    // Retry succeeds and deletes device, email, and customer shards cleanly
    await purgeDeletedCustomersFromAdmissionShards({
      getCoordinatorStub,
      eventId: EVENT_ID,
      deletedCustomerIds: ['cust-1'],
    });
    expect(stores.get(custShard)?.map.size).toBe(0);
    expect(stores.get(devShard)?.map.size).toBe(0);
    expect(stores.get(emailShard)?.map.size).toBe(0);
  });

  it('retries rollbackShardOwner and throws 503 after 3 failures', async () => {
    let calls = 0;
    await rollbackShardOwner(
      () => ({
        fetch: (async () => {
          calls += 1;
          return new Response('{}', { status: calls < 2 ? 500 : 200 });
        }) as unknown as typeof fetch,
      }),
      'shard-1',
      'dev:k',
      'cust-1'
    );
    expect(calls).toBe(2);

    await expect(
      rollbackShardOwner(
        () => ({
          fetch: (async () =>
            new Response('err', { status: 503 })) as unknown as typeof fetch,
        }),
        'shard-1',
        'dev:k',
        'cust-1'
      )
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_ROLLBACK_FAILED',
      status: 503,
    });
  });

  it('computes 64-char hex HMAC for native:<lowercase fingerprint>', async () => {
    const h1 = await computePepperedDeviceHash(
      'A'.repeat(64),
      'pepper-32-chars-minimum-value!!'
    );
    const h2 = await computePepperedDeviceHash(
      'a'.repeat(64),
      'pepper-32-chars-minimum-value!!'
    );
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
  });
});
