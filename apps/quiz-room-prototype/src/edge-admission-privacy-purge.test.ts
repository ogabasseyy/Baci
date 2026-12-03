import { describe, expect, it, vi } from 'vitest';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { purgeDeletedCustomersFromAdmissionShards } from './edge-admission-privacy-purge';
import {
  ensureShardAlarmAt,
  purgeAtomicKeyInShard,
} from './edge-admission-purge';
import { reindexCustomerEmailInShards } from './edge-admission-release';
import { cleanupReplacedProvisionalClaims } from './edge-control-state-cache';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const DEV_HASH = 'a'.repeat(64);

describe('edge-admission-privacy-purge & indefinite retention', () => {
  it('refuses to delete customer metadata when a dependent purge returns a malformed 2xx body', async () => {
    const deletedKeys: string[] = [];
    const getCoordinatorStub = (name: string) => ({
      fetch: vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (name.startsWith('edge-adm-cust:') && body.readOnly) {
          return new Response(
            JSON.stringify({
              deleted: false,
              previous: { deviceHash: DEV_HASH },
            }),
            { status: 200 }
          );
        }
        if (name.startsWith('edge-adm-dev:')) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        deletedKeys.push(String(body.key));
        return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      }) as unknown as typeof fetch,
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
    expect(deletedKeys).toEqual([]);
  });

  it('skips setAlarm for indefinite fail-closed retention (Number.MAX_SAFE_INTEGER)', async () => {
    const setAlarm = vi.fn();
    const storage = {
      getAlarm: vi.fn(async () => null),
      setAlarm,
    } as unknown as CoordinatorEdgeStorageLike;

    await ensureShardAlarmAt(storage, Number.MAX_SAFE_INTEGER);
    expect(setAlarm).not.toHaveBeenCalled();
  });

  it('generation-fences owner rollback so stale release never deletes permanent or newer provisional claims', async () => {
    const map = new Map<string, unknown>([
      ['dev:perm', 'cust-1'],
      [
        'dev:newer',
        {
          ownerId: 'cust-1',
          checkInRequestId: 'req-2',
          provisionalExpiresAtMs: 99_000,
        },
      ],
      [
        'dev:match',
        {
          ownerId: 'cust-1',
          checkInRequestId: 'req-1',
          provisionalExpiresAtMs: 50_000,
        },
      ],
    ]);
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
    const storage = {
      ...ops,
      transaction: (fn: (t: typeof ops) => Promise<unknown>) => fn(ops),
      getAlarm: async () => null,
      setAlarm: async () => {},
    } as unknown as CoordinatorEdgeStorageLike;

    expect(
      await purgeAtomicKeyInShard(
        storage,
        'dev:perm',
        'cust-1',
        false,
        undefined,
        undefined,
        'req-1'
      )
    ).toMatchObject({ deleted: false });
    expect(map.get('dev:perm')).toBe('cust-1');

    expect(
      await purgeAtomicKeyInShard(
        storage,
        'dev:newer',
        'cust-1',
        false,
        undefined,
        undefined,
        'req-1'
      )
    ).toMatchObject({ deleted: false });
    expect(map.has('dev:newer')).toBe(true);

    expect(
      await purgeAtomicKeyInShard(
        storage,
        'dev:match',
        'cust-1',
        false,
        undefined,
        undefined,
        'req-1'
      )
    ).toMatchObject({ deleted: true });
    expect(map.has('dev:match')).toBe(false);

    // Delayed cleanupReplacedProvisionalClaims passes replacedRequestId so a
    // newer finalized claim on the old device is never deleted.
    const purgeBodies: unknown[] = [];
    await cleanupReplacedProvisionalClaims({
      getCoordinatorStub: () => ({
        fetch: vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
          purgeBodies.push(JSON.parse(String(init?.body ?? '{}')));
          return new Response(JSON.stringify({ deleted: false }), {
            status: 200,
          });
        }) as unknown as typeof fetch,
      }),
      eventId: EVENT_ID,
      customerId: 'cust-1',
      currentDeviceHash: 'b'.repeat(64),
      replaced: {
        deviceHashes: [DEV_HASH],
        normalizedEmailHashes: [],
        replacedRequestId: 'req-old',
      },
    });
    expect(purgeBodies).toEqual([
      {
        key: `dev:${EVENT_ID}:${DEV_HASH}`,
        expectedOwnerId: 'cust-1',
        requireProvisionalRequestId: 'req-old',
      },
    ]);
  });

  it('removes email_fence on customer shard during privacy purge even when no admission exists', async () => {
    const purgedKeys: string[] = [];
    const getCoordinatorStub = () => ({
      fetch: vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (!body.readOnly && body.key) purgedKeys.push(String(body.key));
        return new Response(JSON.stringify({ deleted: !body.readOnly }), {
          status: 200,
        });
      }) as unknown as typeof fetch,
    });
    await purgeDeletedCustomersFromAdmissionShards({
      getCoordinatorStub,
      eventId: EVENT_ID,
      deletedCustomerIds: ['cust-1'],
    });
    expect(purgedKeys).toContain(`email_fence:${EVENT_ID}:cust-1`);
  });

  it('reindexCustomerEmailInShards rejects provisional reservations with 409 and rolls back new email claim on 403 deletion fence', async () => {
    await expect(
      reindexCustomerEmailInShards({
        getCoordinatorStub: () => ({
          fetch: vi.fn(
            async () =>
              new Response(
                JSON.stringify({
                  deleted: false,
                  previous: { deviceHash: DEV_HASH, provisional: true },
                }),
                { status: 200 }
              )
          ) as unknown as typeof fetch,
        }),
        eventId: EVENT_ID,
        customerId: 'cust-1',
        normalizedEmailHash: 'e'.repeat(64),
        retentionExpiresAtMs: 9_999_999,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_CONFLICT',
      status: 409,
    });

    const rolledBack: unknown[] = [];
    await expect(
      reindexCustomerEmailInShards({
        getCoordinatorStub: (name) => ({
          fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const body = JSON.parse(String(init?.body ?? '{}'));
            if (String(input).endsWith('/internal/edge-claim-purge')) {
              if (body.readOnly) {
                return new Response(
                  JSON.stringify({
                    deleted: false,
                    previous: { deviceHash: DEV_HASH, provisional: false },
                  }),
                  { status: 200 }
                );
              }
              rolledBack.push(body);
              return new Response(JSON.stringify({ deleted: true }), {
                status: 200,
              });
            }
            if (name.startsWith('edge-adm-cust:')) {
              return new Response(
                JSON.stringify({
                  code: 'QUIZ_CUSTOMER_DELETED',
                  error: 'deleted',
                }),
                { status: 403 }
              );
            }
            return new Response(JSON.stringify({ ok: true, created: true }), {
              status: 200,
            });
          }) as unknown as typeof fetch,
        }),
        eventId: EVENT_ID,
        customerId: 'cust-1',
        normalizedEmailHash: 'e'.repeat(64),
        retentionExpiresAtMs: 9_999_999,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_CUSTOMER_DELETED', status: 403 });
    expect(rolledBack).toHaveLength(1);
    expect(rolledBack[0]).toMatchObject({
      key: `email:${EVENT_ID}:${'e'.repeat(64)}`,
      expectedOwnerId: 'cust-1',
      requireProvisionalRequestId: expect.any(String),
    });
  });
});
