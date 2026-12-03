import { describe, expect, it } from 'vitest';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { claimAtomicKeyInShard } from './edge-shard-claim';

function makeStorage(initial: Record<string, unknown> = {}) {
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
    setAlarm: async () => {},
  };
  return { storage, map };
}

describe('edge-shard-finalize-claim', () => {
  it('increments monotonic finalizingGeneration on lease expiry and blocks stale finalizers on dependent shards', async () => {
    const provDev = {
      ownerId: 'cust-1',
      provisionalExpiresAtMs: 50_000,
      checkInRequestId: 'req-1',
    };
    const { storage, map } = makeStorage({
      'cust:ev:cust-1': {
        admissionId: 'adm-1',
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'a'.repeat(64),
        checkInRequestId: 'req-1',
        admittedAtMs: 1_000,
        provisional: true,
        provisionalExpiresAtMs: 50_000,
      },
      'dev:ev:aaa': provDev,
    });

    const leaseA = await claimAtomicKeyInShard(storage, {
      kind: 'finalize_admission',
      key: 'cust:ev:cust-1',
      checkInRequestId: 'req-1',
      finalizeAttemptId: 'att-A',
      claimFinalizerLeaseMs: 15_000,
      nowMs: 1_000,
      retentionExpiresAtMs: 999_999,
    });
    expect(leaseA).toMatchObject({ ok: true, finalizingGeneration: 1 });

    // Lease B takes over after A's 15s lease expires and receives generation 2.
    const leaseB = await claimAtomicKeyInShard(storage, {
      kind: 'finalize_admission',
      key: 'cust:ev:cust-1',
      checkInRequestId: 'req-1',
      finalizeAttemptId: 'att-B',
      claimFinalizerLeaseMs: 15_000,
      nowMs: 20_000,
      retentionExpiresAtMs: 999_999,
    });
    expect(leaseB).toMatchObject({ ok: true, finalizingGeneration: 2 });

    // B promotes device owner with generation 2.
    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'unique_owner',
        key: 'dev:ev:aaa',
        ownerId: 'cust-1',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
        requireProvisionalRequestId: 'req-1',
        finalizeAttemptId: 'att-B',
        finalizeGeneration: 2,
      })
    ).toMatchObject({ ok: true, previousProvisional: provDev });

    // Delayed A (generation 1) cannot retag or restore B's generation-2 owner.
    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'unique_owner',
        key: 'dev:ev:aaa',
        ownerId: 'cust-1',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
        requireProvisionalRequestId: 'req-1',
        finalizeAttemptId: 'att-A',
        finalizeGeneration: 1,
      })
    ).toMatchObject({
      ok: false,
      status: 409,
      code: 'QUIZ_ADMISSION_CONFLICT',
    });
    expect(map.get('dev:ev:aaa')).toMatchObject({
      ownerId: 'cust-1',
      finalizedByAttemptId: 'att-B',
      finalizedByGeneration: 2,
    });
  });

  it('generation-fences email_fence rollback and serializes overlapping pending email edits', async () => {
    const { storage, map } = makeStorage();
    await claimAtomicKeyInShard(storage, {
      kind: 'email_fence',
      key: 'ef:ev:cust-1',
      customerKey: 'cust:ev:cust-1',
      normalizedEmailHash: 'email-y',
      revisionId: 'rev-1',
      pending: true,
      nowMs: 1_000,
      expiresAtMs: 31_000,
    });

    // Overlapping edit rev-2 is rejected while rev-1 is pending.
    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'email_fence',
        key: 'ef:ev:cust-1',
        customerKey: 'cust:ev:cust-1',
        normalizedEmailHash: 'email-z',
        revisionId: 'rev-2',
        pending: true,
        nowMs: 2_000,
        expiresAtMs: 32_000,
      })
    ).toMatchObject({
      ok: false,
      status: 409,
      code: 'QUIZ_ADMISSION_CONFLICT',
    });

    await claimAtomicKeyInShard(storage, {
      kind: 'email_fence',
      key: 'ef:ev:cust-1',
      normalizedEmailHash: '',
      rollbackRevisionId: 'rev-other',
    });
    expect(map.has('ef:ev:cust-1')).toBe(true);

    await claimAtomicKeyInShard(storage, {
      kind: 'email_fence',
      key: 'ef:ev:cust-1',
      normalizedEmailHash: '',
      rollbackRevisionId: 'rev-1',
    });
    expect(map.has('ef:ev:cust-1')).toBe(false);

    // Serialized edit: commit Y, stage Z, then roll back Z -> restores Y.
    await claimAtomicKeyInShard(storage, {
      kind: 'email_fence',
      key: 'ef:ev:cust-1',
      normalizedEmailHash: 'email-y',
      revisionId: 'rev-y',
      pending: false,
      nowMs: 1_000,
      expiresAtMs: 31_000,
    });
    await claimAtomicKeyInShard(storage, {
      kind: 'email_fence',
      key: 'ef:ev:cust-1',
      normalizedEmailHash: 'email-z',
      revisionId: 'rev-z',
      pending: true,
      nowMs: 2_000,
      expiresAtMs: 32_000,
    });
    await claimAtomicKeyInShard(storage, {
      kind: 'email_fence',
      key: 'ef:ev:cust-1',
      normalizedEmailHash: '',
      rollbackRevisionId: 'rev-z',
    });
    expect(map.get('ef:ev:cust-1')).toMatchObject({
      normalizedEmailHash: 'email-y',
      revisionId: 'rev-y',
      pending: false,
    });

    // Delayed staging for already-cancelled rev-z is rejected with 409.
    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'email_fence',
        key: 'ef:ev:cust-1',
        normalizedEmailHash: 'email-z',
        revisionId: 'rev-z',
        pending: true,
        nowMs: 3_000,
        expiresAtMs: 33_000,
      })
    ).toMatchObject({
      ok: false,
      status: 409,
      code: 'QUIZ_ADMISSION_CONFLICT',
    });
  });
});
