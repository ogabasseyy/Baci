import { describe, expect, it } from 'vitest';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { EDGE_CLAIM_RETENTION_KEY } from './edge-admission-purge';
import { claimAtomicKeyInShard } from './edge-shard-claim';

function makeStorage(
  initial: Record<string, unknown> = {},
  options: { failSetAlarm?: boolean; initialAlarm?: number | null } = {}
) {
  const map = new Map<string, unknown>(Object.entries(initial));
  let alarm = options.initialAlarm ?? null;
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
  const storage: CoordinatorEdgeStorageLike = {
    ...ops,
    transaction: (fn) => fn(ops),
    async getAlarm() {
      return alarm;
    },
    async setAlarm(t: number) {
      if (options.failSetAlarm) throw new Error('alarm failed');
      alarm = t;
    },
  };
  return { map, storage, getAlarm: () => alarm };
}

describe('edge-shard-claim', () => {
  it('enforces unique_owner, single_use, and deletion_fence claims atomically', async () => {
    const { storage } = makeStorage();

    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'unique_owner',
        key: 'dev:1',
        ownerId: 'cust-1',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
      })
    ).toEqual({ ok: true, created: true });

    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'unique_owner',
        key: 'dev:1',
        ownerId: 'cust-2',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
      })
    ).toMatchObject({
      ok: false,
      code: 'QUIZ_DEVICE_LIMIT_REACHED',
      status: 409,
    });

    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'single_use',
        key: 'nonce:1',
        nowMs: 1_000,
        conflictCode: 'QUIZ_APP_ATTESTATION_REQUIRED',
        conflictMessage: 'replayed',
      })
    ).toEqual({ ok: true, created: true });

    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'single_use',
        key: 'nonce:1',
        nowMs: 2_000,
        conflictCode: 'QUIZ_APP_ATTESTATION_REQUIRED',
        conflictMessage: 'replayed',
      })
    ).toMatchObject({ ok: false, status: 403 });

    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'deletion_fence',
        key: 'deleted_cust:1',
        nowMs: 3_000,
      })
    ).toEqual({ ok: true, created: true });
  });

  it('restores BOTH newly created key and prior retention watermark when setAlarm throws', async () => {
    const priorWatermark = 5_000_000;
    const { storage, map } = makeStorage(
      { [EDGE_CLAIM_RETENTION_KEY]: priorWatermark },
      { failSetAlarm: true, initialAlarm: priorWatermark }
    );

    await expect(
      claimAtomicKeyInShard(storage, {
        kind: 'unique_owner',
        key: 'dev:new',
        ownerId: 'cust-1',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
        retentionExpiresAtMs: priorWatermark + 9_999_999,
      })
    ).rejects.toThrow('alarm failed');

    expect(map.has('dev:new')).toBe(false);
    expect(map.get(EDGE_CLAIM_RETENTION_KEY)).toBe(priorWatermark);
  });

  it('expires provisional unique_owner claims after provisionalExpiresAtMs for another customer', async () => {
    const { storage } = makeStorage();
    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'unique_owner',
        key: 'dev:prov',
        ownerId: 'cust-1',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
        provisionalExpiresAtMs: 31_000,
        nowMs: 1_000,
      })
    ).toEqual({ ok: true, created: true });

    // Before 31_000 -> another customer is rejected
    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'unique_owner',
        key: 'dev:prov',
        ownerId: 'cust-2',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
        nowMs: 20_000,
      })
    ).toMatchObject({ ok: false, status: 409 });

    // At/after 31_000 -> abandoned provisional expires and cust-2 can claim
    expect(
      await claimAtomicKeyInShard(storage, {
        kind: 'unique_owner',
        key: 'dev:prov',
        ownerId: 'cust-2',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
        nowMs: 31_000,
      })
    ).toEqual({ ok: true, created: true });
  });

  it('restores promoted provisional unique_owner and customer claims when setAlarm fails', async () => {
    const provOwner = { ownerId: 'cust-1', provisionalExpiresAtMs: 50_000 };
    const { storage: ownerStorage, map: ownerMap } = makeStorage(
      { 'dev:p1': provOwner },
      { failSetAlarm: true }
    );
    await expect(
      claimAtomicKeyInShard(ownerStorage, {
        kind: 'unique_owner',
        key: 'dev:p1',
        ownerId: 'cust-1',
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage: 'taken',
        nowMs: 1_000,
      })
    ).rejects.toThrow('alarm failed');
    expect(ownerMap.get('dev:p1')).toEqual(provOwner);

    const provCust = {
      admissionId: 'adm-1',
      customerId: 'cust-1',
      userId: 'user-1',
      deviceHash: 'a'.repeat(64),
      checkInRequestId: 'req-1',
      admittedAtMs: 1_000,
      provisional: true,
      provisionalExpiresAtMs: 31_000,
    };
    const { storage: custStorage, map: custMap } = makeStorage(
      { 'cust:p1': provCust },
      { failSetAlarm: true }
    );
    await expect(
      claimAtomicKeyInShard(custStorage, {
        kind: 'finalize_admission',
        key: 'cust:p1',
        checkInRequestId: 'req-1',
        retentionExpiresAtMs: 999_999,
      })
    ).rejects.toThrow('alarm failed');
    expect(custMap.get('cust:p1')).toEqual(provCust);
  });

  it('merges changed email into an existing provisional reservation on matching checkInRequestId', async () => {
    const { storage, map } = makeStorage({
      'cust:p2': {
        admissionId: 'adm-1',
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'a'.repeat(64),
        normalizedEmailHash: 'e1',
        checkInRequestId: 'req-1',
        admittedAtMs: 1_000,
        provisional: true,
        provisionalExpiresAtMs: 31_000,
      },
    });
    const res = await claimAtomicKeyInShard(storage, {
      kind: 'customer_admission',
      key: 'cust:p2',
      record: {
        admissionId: 'adm-1',
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'a'.repeat(64),
        normalizedEmailHash: 'e2',
        checkInRequestId: 'req-1',
        admittedAtMs: 2_000,
        provisional: true,
        provisionalExpiresAtMs: 32_000,
      },
    });
    expect(res).toMatchObject({ ok: true, reused: true });
    expect(
      (map.get('cust:p2') as { normalizedEmailHashes?: string[] })
        .normalizedEmailHashes
    ).toEqual(['e1', 'e2']);

    const cleared = await claimAtomicKeyInShard(storage, {
      kind: 'customer_admission',
      key: 'cust:p2',
      clearEmailHash: 'e1',
      record: {
        admissionId: 'adm-1',
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'a'.repeat(64),
        checkInRequestId: 'req-1',
        admittedAtMs: 2_500,
        provisional: true,
        provisionalExpiresAtMs: 32_500,
      },
    });
    expect(cleared).toMatchObject({
      ok: true,
      reused: true,
      replacedProvisional: { deviceHashes: [], normalizedEmailHashes: ['e1'] },
    });
  });

  it('recovers an expired interrupted releasing provisional reservation after TTL', async () => {
    const { storage, map } = makeStorage({
      'cust:rel': {
        admissionId: 'adm-old',
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'a'.repeat(64),
        normalizedEmailHash: 'e-old',
        checkInRequestId: 'req-old',
        admittedAtMs: 1_000,
        provisional: true,
        releasing: true,
        provisionalExpiresAtMs: 31_000,
      },
    });
    const res = await claimAtomicKeyInShard(storage, {
      kind: 'customer_admission',
      key: 'cust:rel',
      record: {
        admissionId: 'adm-new',
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'b'.repeat(64),
        normalizedEmailHash: 'e-new',
        checkInRequestId: 'req-new',
        admittedAtMs: 35_000,
        provisional: true,
        provisionalExpiresAtMs: 65_000,
      },
    });
    expect(res).toMatchObject({
      ok: true,
      reused: false,
      replacedProvisional: {
        deviceHashes: ['a'.repeat(64)],
        normalizedEmailHashes: ['e-old'],
      },
    });
    expect((map.get('cust:rel') as { releasing?: boolean }).releasing).toBe(
      undefined
    );
  });
});
