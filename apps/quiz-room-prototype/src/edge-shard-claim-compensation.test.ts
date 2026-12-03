import { describe, expect, it, vi } from 'vitest';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { reindexCustomerEmailInShards } from './edge-admission-release';
import { claimAtomicKeyInShard } from './edge-shard-claim';

function makeStorage(
  initial: Record<string, unknown> = {},
  onSetAlarm?: () => Promise<void>
) {
  const map = new Map<string, unknown>(Object.entries(initial));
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
    setAlarm: onSetAlarm ?? (async () => {}),
  };
  return { storage, map };
}

describe('edge-shard-claim alarm compensation & provisional email reindex fence', () => {
  it('sealPermanent seals a restored provisional matching checkInRequestId to bare string and rejects missing keys', async () => {
    const { storage, map } = makeStorage({
      'dev:k': {
        ownerId: 'cust-1',
        provisionalExpiresAtMs: 50_000,
        checkInRequestId: 'req-1',
      },
    });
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

  it('preserves a claim adopted and sealed by request B when request A alarm setup fails', async () => {
    let sealOnAlarm: (() => void) | undefined;
    const { storage, map } = makeStorage({}, async () => {
      sealOnAlarm?.();
      throw new Error('alarm boom');
    });
    sealOnAlarm = () => {
      map.set('dev:race', 'cust-1');
    };

    await expect(
      claimAtomicKeyInShard(storage, {
        kind: 'unique_owner',
        key: 'dev:race',
        ownerId: 'cust-1',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
        provisionalExpiresAtMs: 50_000,
        checkInRequestId: 'req-A',
        nowMs: 1_000,
      })
    ).rejects.toThrow('alarm boom');

    expect(map.get('dev:race')).toBe('cust-1');
  });

  it('rejects email reindex with 409 when an active provisional admission exists', async () => {
    const getCoordinatorStub = () => ({
      fetch: vi.fn(async () => {
        return new Response(
          JSON.stringify({
            deleted: false,
            previous: {
              deviceHash: 'a'.repeat(64),
              checkInRequestId: 'req-live',
              provisional: true,
              provisionalExpiresAtMs: Date.now() + 30_000,
            },
          }),
          { status: 200 }
        );
      }) as unknown as typeof fetch,
    });

    await expect(
      reindexCustomerEmailInShards({
        getCoordinatorStub,
        eventId: '11111111-1111-4111-8111-111111111111',
        customerId: 'cust-1',
        normalizedEmailHash: 'e'.repeat(64),
        retentionExpiresAtMs: Date.now() + 60_000,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_CONFLICT',
      status: 409,
    });
  });

  it('fences pre-admission email edits atomically and rejects stale check-ins with 409', async () => {
    const { storage } = makeStorage();
    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'email_fence',
        key: 'email_fence:ev:cust-1',
        customerKey: 'cust:ev:cust-1',
        normalizedEmailHash: 'email-y',
        retentionExpiresAtMs: 999_999,
      })
    ).toEqual({ ok: true, created: true });

    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'customer_admission',
        key: 'cust:ev:cust-1',
        emailFenceKey: 'email_fence:ev:cust-1',
        record: {
          admissionId: 'adm-1',
          customerId: 'cust-1',
          userId: 'user-1',
          deviceHash: 'a'.repeat(64),
          normalizedEmailHash: 'email-x',
          checkInRequestId: 'req-1',
          admittedAtMs: 1_000,
          provisional: true,
          provisionalExpiresAtMs: 31_000,
        },
      })
    ).toMatchObject({ ok: false, status: 409, code: 'QUIZ_EMAIL_CHANGED' });
  });

  it('rejects finalize_admission with 409 when provisional deviceHash was replaced during finalization', async () => {
    const { storage } = makeStorage({
      'cust:dev-race': {
        admissionId: 'adm-1',
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'b'.repeat(64),
        checkInRequestId: 'req-1',
        admittedAtMs: 2_000,
        provisional: true,
        provisionalExpiresAtMs: 32_000,
      },
    });
    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'finalize_admission',
        key: 'cust:dev-race',
        checkInRequestId: 'req-1',
        deviceHash: 'a'.repeat(64),
        retentionExpiresAtMs: 999_999,
      })
    ).toMatchObject({
      ok: false,
      status: 409,
      code: 'QUIZ_ADMISSION_CONFLICT',
    });
  });

  it('serializes overlapping finalizers with a customer-shard leader lease and generation-fences email_fence rollback', async () => {
    const { storage, map } = makeStorage({
      'cust:lease': {
        admissionId: 'adm-1',
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'a'.repeat(64),
        checkInRequestId: 'req-1',
        admittedAtMs: 1_000,
        provisional: true,
        provisionalExpiresAtMs: 31_000,
      },
    });
    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'finalize_admission',
        key: 'cust:lease',
        checkInRequestId: 'req-1',
        finalizeAttemptId: 'att-A',
        claimFinalizerLeaseMs: 15_000,
        nowMs: 1_000,
        retentionExpiresAtMs: 999_999,
      })
    ).toMatchObject({ ok: true });
    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'finalize_admission',
        key: 'cust:lease',
        checkInRequestId: 'req-1',
        finalizeAttemptId: 'att-B',
        claimFinalizerLeaseMs: 15_000,
        nowMs: 5_000,
        retentionExpiresAtMs: 999_999,
      })
    ).toMatchObject({
      ok: false,
      status: 409,
      code: 'QUIZ_ADMISSION_CONFLICT',
    });

    await claimAtomicKeyInShard(storage, {
      kind: 'email_fence',
      key: 'ef:1',
      normalizedEmailHash: 'email-y',
      revisionId: 'rev-1',
      expiresAtMs: 50_000,
    });
    await claimAtomicKeyInShard(storage, {
      kind: 'email_fence',
      key: 'ef:1',
      normalizedEmailHash: '',
      rollbackRevisionId: 'rev-wrong',
    });
    expect(map.has('ef:1')).toBe(true);
    await claimAtomicKeyInShard(storage, {
      kind: 'email_fence',
      key: 'ef:1',
      normalizedEmailHash: '',
      rollbackRevisionId: 'rev-1',
    });
    expect(map.has('ef:1')).toBe(false);
  });
});
