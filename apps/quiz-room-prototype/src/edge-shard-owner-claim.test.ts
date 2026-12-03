import { describe, expect, it } from 'vitest';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { claimAtomicKeyInShard } from './edge-shard-claim';

function makeStorage(initial: Record<string, unknown> = {}) {
  const map = new Map<string, unknown>(Object.entries(initial));
  const ops = {
    async get<T>(key: string) {
      return map.get(key) as T | undefined;
    },
    async put(key: string, value: unknown) {
      map.set(key, value);
    },
    async delete(key: string) {
      return map.delete(key);
    },
  };
  const storage: CoordinatorEdgeStorageLike = {
    ...ops,
    transaction: (fn) => fn(ops),
    async getAlarm() {
      return null;
    },
    async setAlarm() {},
  };
  return { storage, map };
}

describe('edge-shard-owner-claim generation-atomic promotion and restore', () => {
  it('refuses to recreate a missing/purged key or promote a superseded provisional', async () => {
    const { storage: emptyStorage, map: emptyMap } = makeStorage();
    expect(
      await claimAtomicKeyInShard(emptyStorage, {
        kind: 'unique_owner',
        key: 'dev:k',
        ownerId: 'cust-1',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
        requireProvisionalRequestId: 'req-1',
      })
    ).toMatchObject({
      ok: false,
      status: 409,
      code: 'QUIZ_ADMISSION_CONFLICT',
    });
    expect(emptyMap.has('dev:k')).toBe(false);

    const newerProv = {
      ownerId: 'cust-1',
      provisionalExpiresAtMs: 90_000,
      checkInRequestId: 'req-2',
    };
    const { storage: supStorage, map: supMap } = makeStorage({
      'dev:k': newerProv,
    });
    expect(
      await claimAtomicKeyInShard(supStorage, {
        kind: 'unique_owner',
        key: 'dev:k',
        ownerId: 'cust-1',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
        requireProvisionalRequestId: 'req-1',
      })
    ).toMatchObject({
      ok: false,
      status: 409,
      code: 'QUIZ_ADMISSION_CONFLICT',
    });
    expect(supMap.get('dev:k')).toEqual(newerProv);
  });

  it('promotes matching provisional, returns previousProvisional, and restores on rollback', async () => {
    const prov = {
      ownerId: 'cust-1',
      provisionalExpiresAtMs: 50_000,
      checkInRequestId: 'req-1',
    };
    const { storage, map } = makeStorage({ 'dev:k': prov });

    const promoted = await claimAtomicKeyInShard(storage, {
      kind: 'unique_owner',
      key: 'dev:k',
      ownerId: 'cust-1',
      conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
      conflictMessage: 'taken',
      requireProvisionalRequestId: 'req-1',
    });
    expect(promoted).toEqual({
      ok: true,
      created: false,
      previousProvisional: prov,
    });
    expect(map.get('dev:k')).toBe('cust-1');

    const restored = await claimAtomicKeyInShard(storage, {
      kind: 'unique_owner',
      key: 'dev:k',
      ownerId: 'cust-1',
      conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
      conflictMessage: 'taken',
      restoreProvisional: prov,
    });
    expect(restored).toEqual({ ok: true, created: false });
    expect(map.get('dev:k')).toEqual(prov);
  });

  it('clears reactivated email from inherited staleEmailHashes during expired provisional replacement', async () => {
    const { storage, map } = makeStorage({
      'cust:cycle': {
        admissionId: 'adm-b',
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'a'.repeat(64),
        normalizedEmailHash: 'email-b',
        normalizedEmailHashes: ['email-a', 'email-b'],
        staleEmailHashes: ['email-a'],
        checkInRequestId: 'req-b',
        admittedAtMs: 10_000,
        provisional: true,
        provisionalExpiresAtMs: 40_000,
      },
    });

    const res = await claimAtomicKeyInShard(storage, {
      kind: 'customer_admission',
      key: 'cust:cycle',
      record: {
        admissionId: 'adm-a2',
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'a'.repeat(64),
        normalizedEmailHash: 'email-a',
        checkInRequestId: 'req-a2',
        admittedAtMs: 50_000,
        provisional: true,
        provisionalExpiresAtMs: 80_000,
      },
    });
    expect(res).toMatchObject({
      ok: true,
      reused: false,
      replacedProvisional: {
        deviceHashes: [],
        normalizedEmailHashes: ['email-b'],
      },
    });
    expect(
      (map.get('cust:cycle') as { staleEmailHashes?: string[] })
        .staleEmailHashes
    ).toEqual(['email-b']);
  });

  it('fences restoreProvisional with finalizeAttemptId so a concurrent finalizer is never downgraded', async () => {
    const prov = {
      ownerId: 'cust-1',
      provisionalExpiresAtMs: 50_000,
      checkInRequestId: 'req-1',
    };
    const { storage, map } = makeStorage({ 'dev:fence': prov });

    await claimAtomicKeyInShard(storage, {
      kind: 'unique_owner',
      key: 'dev:fence',
      ownerId: 'cust-1',
      conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
      conflictMessage: 'taken',
      requireProvisionalRequestId: 'req-1',
      finalizeAttemptId: 'att-A',
    });
    await claimAtomicKeyInShard(storage, {
      kind: 'unique_owner',
      key: 'dev:fence',
      ownerId: 'cust-1',
      conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
      conflictMessage: 'taken',
      requireProvisionalRequestId: 'req-1',
      finalizeAttemptId: 'att-B',
    });
    await claimAtomicKeyInShard(storage, {
      kind: 'unique_owner',
      key: 'dev:fence',
      ownerId: 'cust-1',
      conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
      conflictMessage: 'taken',
      expectedFinalizeAttemptId: 'att-A',
      restoreProvisional: prov,
    });
    expect(map.get('dev:fence')).toEqual({
      ownerId: 'cust-1',
      finalizedByAttemptId: 'att-B',
    });
  });
});
