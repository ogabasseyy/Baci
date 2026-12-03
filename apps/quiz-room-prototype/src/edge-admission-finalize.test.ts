import { describe, expect, it, vi } from 'vitest';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { finalizeOriginAdmissionInShards } from './edge-admission-finalize';
import { releaseOriginAdmissionFromShards } from './edge-admission-release';
import { claimAtomicKeyInShard } from './edge-shard-claim';
import { admitAcrossShardedEdgeStores } from './edge-sharded-admission';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const DEV_1 = 'a'.repeat(64);

describe('edge-admission-finalize & malformed release responses', () => {
  it('rejects a stale finalizer BEFORE promoting any dependent device/email shards', async () => {
    const promotedShards: string[] = [];
    const getCoordinatorStub = (name: string) => ({
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/internal/edge-claim-purge')) {
          return new Response(
            JSON.stringify({
              deleted: false,
              previous: {
                deviceHash: DEV_1,
                normalizedEmailHash: 'e'.repeat(64),
                checkInRequestId: 'newer-req-id',
                provisional: true,
              },
            }),
            { status: 200 }
          );
        }
        promotedShards.push(name);
        return new Response(JSON.stringify({ ok: true, created: false }), {
          status: 200,
        });
      }) as unknown as typeof fetch,
    });

    await expect(
      finalizeOriginAdmissionInShards({
        getCoordinatorStub,
        eventId: EVENT_ID,
        customerId: 'cust-1',
        checkInRequestId: 'stale-req-id',
        retentionExpiresAtMs: 9_999_999,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_FINALIZE_FAILED',
      status: 409,
    });
    expect(promotedShards).toEqual([]);
  });

  it('rejects malformed first-phase release 2xx bodies instead of returning released: false', async () => {
    const getCoordinatorStub = () => ({
      fetch: vi.fn(async () => {
        return new Response(JSON.stringify({ unexpected: true }), {
          status: 200,
        });
      }) as unknown as typeof fetch,
    });

    await expect(
      releaseOriginAdmissionFromShards({
        getCoordinatorStub,
        eventId: EVENT_ID,
        customerId: 'cust-1',
        checkInRequestId: 'req-1',
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_ROLLBACK_FAILED',
      status: 503,
    });
  });

  it('rolls back promoted device/email claims when finalize_admission rejects with 403 deletion fence', async () => {
    const rolledBackKeys: string[] = [];
    const getCoordinatorStub = (name: string) => ({
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (url.endsWith('/internal/edge-claim-purge') && body.readOnly) {
          return new Response(
            JSON.stringify({
              deleted: false,
              previous: {
                deviceHash: DEV_1,
                normalizedEmailHash: 'e'.repeat(64),
                checkInRequestId: 'req-1',
                provisional: true,
              },
            }),
            { status: 200 }
          );
        }
        if (url.endsWith('/internal/edge-claim-purge')) {
          rolledBackKeys.push(String(body.key));
          return new Response(JSON.stringify({ deleted: true }), {
            status: 200,
          });
        }
        if (name.startsWith('edge-adm-cust:')) {
          return new Response(
            JSON.stringify({ code: 'QUIZ_CUSTOMER_DELETED', error: 'deleted' }),
            { status: 403 }
          );
        }
        return new Response(JSON.stringify({ ok: true, created: false }), {
          status: 200,
        });
      }) as unknown as typeof fetch,
    });

    await expect(
      finalizeOriginAdmissionInShards({
        getCoordinatorStub,
        eventId: EVENT_ID,
        customerId: 'cust-1',
        checkInRequestId: 'req-1',
        retentionExpiresAtMs: 9_999_999,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_FINALIZE_FAILED',
      status: 403,
    });
    expect(rolledBackKeys).toEqual([
      `dev:${EVENT_ID}:${DEV_1}`,
      `email:${EVENT_ID}:${'e'.repeat(64)}`,
    ]);
  });

  it('preserves a concurrently adopted device claim when a sibling direct check-in fails on email', async () => {
    const rolledBackKeys: string[] = [];
    const getCoordinatorStub = (name: string) => ({
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (name.startsWith('edge-adm-cust:') && body.readOnly) {
          return new Response(
            JSON.stringify({
              deleted: false,
              previous: { deviceHash: DEV_1, provisional: false },
            }),
            { status: 200 }
          );
        }
        if (name.startsWith('edge-adm-email:')) {
          return new Response(
            JSON.stringify({
              code: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
              error: 'email taken',
            }),
            { status: 409 }
          );
        }
        if (url.endsWith('/internal/edge-claim-purge')) {
          rolledBackKeys.push(String(body.key));
          return new Response(JSON.stringify({ deleted: true }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ ok: true, created: true }), {
          status: 200,
        });
      }) as unknown as typeof fetch,
    });

    await expect(
      admitAcrossShardedEdgeStores({
        getCoordinatorStub,
        eventId: EVENT_ID,
        merchantId: '22222222-2222-4222-8222-222222222222',
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: DEV_1,
        normalizedEmailHash: 'e'.repeat(64),
        checkInRequestId: 'req-1',
        skipControlStateCheck: true,
        nowMs: 1_000,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
      status: 409,
    });
    expect(rolledBackKeys).toEqual([]);
  });

  it('sends generation-fenced expectedFinalizeAttemptId when restoring sibling promotions on partial failure', async () => {
    const restoredCalls: Array<{
      restoreProvisional: unknown;
      expectedFinalizeAttemptId: unknown;
    }> = [];
    let promotedAttemptId: unknown;
    const provDev = {
      ownerId: 'cust-1',
      provisionalExpiresAtMs: 50_000,
      checkInRequestId: 'req-1',
    };
    const getCoordinatorStub = (name: string) => ({
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (url.endsWith('/internal/edge-claim-purge') && body.readOnly) {
          return new Response(
            JSON.stringify({
              deleted: false,
              previous: {
                deviceHash: DEV_1,
                normalizedEmailHash: 'e'.repeat(64),
                checkInRequestId: 'req-1',
                provisional: true,
              },
            }),
            { status: 200 }
          );
        }
        if (name.startsWith('edge-adm-dev:')) {
          if (body.restoreProvisional) {
            restoredCalls.push({
              restoreProvisional: body.restoreProvisional,
              expectedFinalizeAttemptId: body.expectedFinalizeAttemptId,
            });
            return new Response(JSON.stringify({ ok: true, created: false }), {
              status: 200,
            });
          }
          promotedAttemptId = body.finalizeAttemptId;
          return new Response(
            JSON.stringify({
              ok: true,
              created: false,
              previousProvisional: provDev,
            }),
            { status: 200 }
          );
        }
        if (name.startsWith('edge-adm-email:')) {
          return new Response(
            JSON.stringify({
              code: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
              error: 'email taken',
            }),
            { status: 409 }
          );
        }
        return new Response('unexpected', { status: 500 });
      }) as unknown as typeof fetch,
    });

    await expect(
      finalizeOriginAdmissionInShards({
        getCoordinatorStub,
        eventId: EVENT_ID,
        customerId: 'cust-1',
        checkInRequestId: 'req-1',
        retentionExpiresAtMs: 9_999_999,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_FINALIZE_FAILED',
      status: 503,
    });
    expect(typeof promotedAttemptId).toBe('string');
    expect(restoredCalls).toEqual([
      {
        restoreProvisional: provDev,
        expectedFinalizeAttemptId: promotedAttemptId,
      },
    ]);
  });

  it('sealPermanent seals a restored provisional matching checkInRequestId to bare string and rejects missing keys', async () => {
    const map = new Map<string, unknown>([
      [
        'dev:k',
        {
          ownerId: 'cust-1',
          provisionalExpiresAtMs: 50_000,
          checkInRequestId: 'req-1',
        },
      ],
    ]);
    const ops = {
      get: async <T>(k: string) => map.get(k) as T | undefined,
      put: async (k: string, v: unknown) => {
        map.set(k, v);
      },
      delete: async (k: string) => map.delete(k),
    };
    const storage: CoordinatorEdgeStorageLike = {
      ...ops,
      transaction: (fn) => fn(ops),
      getAlarm: async () => null,
      setAlarm: async () => {},
    };
    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'unique_owner',
        key: 'dev:k',
        ownerId: 'cust-1',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
        requireProvisionalRequestId: 'req-1',
        sealPermanent: true,
      })
    ).toEqual({ ok: true, created: false });
    expect(map.get('dev:k')).toBe('cust-1');
    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'unique_owner',
        key: 'dev:missing',
        ownerId: 'cust-1',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
        requireProvisionalRequestId: 'req-1',
        sealPermanent: true,
      })
    ).toMatchObject({
      ok: false,
      status: 409,
      code: 'QUIZ_ADMISSION_CONFLICT',
    });
  });
});
