import { describe, expect, it } from 'vitest';
import type { StoredEdgeAdmission } from './edge-admission-store';
import {
  handleCustomerAdmissionInTxn,
  handleFinalizeAdmissionInTxn,
} from './edge-shard-customer-claim';

const DEV_1 = 'a'.repeat(64);
const DEV_2 = 'b'.repeat(64);
const EMAIL_1 = 'e'.repeat(64);
const EMAIL_2 = 'f'.repeat(64);

function makeTxn(initial: Record<string, unknown> = {}) {
  const map = new Map<string, unknown>(Object.entries(initial));
  return {
    map,
    txn: {
      async get<T>(k: string) {
        return map.get(k) as T | undefined;
      },
      async put(k: string, v: unknown) {
        map.set(k, v);
      },
      async delete(k: string) {
        return map.delete(k);
      },
    },
  };
}

const bump = async (_txn: unknown, retAt: number) => retAt;

describe('edge-shard-customer-claim', () => {
  it('enforces provisional conflict on finalize and allows same-device committed coexistence', async () => {
    const committed: StoredEdgeAdmission = {
      admissionId: '11111111-1111-4111-8111-111111111111',
      customerId: 'cust-1',
      userId: 'user-1',
      deviceHash: DEV_1,
      normalizedEmailHash: EMAIL_1,
      checkInRequestId: 'edge-req-1',
      admittedAtMs: 1_000,
    };
    const { txn } = makeTxn({ 'cust:e1:cust-1': committed });

    // Origin fallback with new request ID & admission ID on SAME device succeeds
    const okRes = await handleFinalizeAdmissionInTxn(
      txn,
      {
        kind: 'finalize_admission',
        key: 'cust:e1:cust-1',
        checkInRequestId: 'origin-req-2',
        admissionId: '22222222-2222-4222-8222-222222222222',
        deviceHash: DEV_1,
        retentionExpiresAtMs: 9_000,
      },
      9_000,
      bump
    );
    expect(okRes.outcome.ok).toBe(true);

    // Different device on committed admission rejects with 409
    const conflictRes = await handleFinalizeAdmissionInTxn(
      txn,
      {
        kind: 'finalize_admission',
        key: 'cust:e1:cust-1',
        checkInRequestId: 'origin-req-3',
        deviceHash: DEV_2,
        retentionExpiresAtMs: 9_000,
      },
      9_000,
      bump
    );
    expect(conflictRes.outcome).toMatchObject({
      ok: false,
      code: 'QUIZ_DEVICE_BINDING_CONFLICT',
      status: 409,
    });

    // Privacy deletion fence rejects finalize atomically with 403
    const { txn: fencedTxn } = makeTxn({
      'cust:e1:cust-1': committed,
      'deleted_cust:e1:cust-1': 5_000,
    });
    const fencedRes = await handleFinalizeAdmissionInTxn(
      fencedTxn,
      {
        kind: 'finalize_admission',
        key: 'cust:e1:cust-1',
        deletionFenceKey: 'deleted_cust:e1:cust-1',
        checkInRequestId: 'edge-req-1',
        deviceHash: DEV_1,
        retentionExpiresAtMs: 9_000,
      },
      9_000,
      bump
    );
    expect(fencedRes.outcome).toMatchObject({
      ok: false,
      code: 'QUIZ_CUSTOMER_DELETED',
      status: 403,
    });
  });

  it('tracks adopted emails and surfaces staleDeviceHashes on retry after expired provisional replacement', async () => {
    const expiredProvisional: StoredEdgeAdmission = {
      admissionId: '11111111-1111-4111-8111-111111111111',
      customerId: 'cust-1',
      userId: 'user-1',
      deviceHash: DEV_1,
      normalizedEmailHash: EMAIL_1,
      checkInRequestId: 'req-1',
      admittedAtMs: 1_000,
      provisional: true,
      provisionalExpiresAtMs: 31_000,
    };
    const { txn, map } = makeTxn({ 'cust:e1:cust-1': expiredProvisional });

    // Overwrite expired provisional with new device + email
    const replaced = await handleCustomerAdmissionInTxn(
      txn,
      {
        kind: 'customer_admission',
        key: 'cust:e1:cust-1',
        record: {
          admissionId: '22222222-2222-4222-8222-222222222222',
          customerId: 'cust-1',
          userId: 'user-1',
          deviceHash: DEV_2,
          normalizedEmailHash: EMAIL_2,
          checkInRequestId: 'req-2',
          admittedAtMs: 40_000,
        },
      },
      99_000,
      bump
    );
    expect(replaced.outcome).toMatchObject({
      ok: true,
      reused: false,
      replacedProvisional: {
        deviceHashes: [DEV_1],
        normalizedEmailHashes: [EMAIL_1],
      },
    });
    const stored = map.get('cust:e1:cust-1') as StoredEdgeAdmission;
    expect(stored.staleDeviceHashes).toEqual([DEV_1]);
    expect(stored.normalizedEmailHashes).toEqual([EMAIL_1, EMAIL_2]);

    // Subsequent retry (reuse branch) STILL returns replacedProvisional so failed cleanup retries!
    const retry = await handleCustomerAdmissionInTxn(
      txn,
      {
        kind: 'customer_admission',
        key: 'cust:e1:cust-1',
        record: {
          admissionId: '22222222-2222-4222-8222-222222222222',
          customerId: 'cust-1',
          userId: 'user-1',
          deviceHash: DEV_2,
          normalizedEmailHash: EMAIL_2,
          checkInRequestId: 'req-3',
          admittedAtMs: 41_000,
        },
      },
      99_000,
      bump
    );
    expect(retry.outcome).toMatchObject({
      ok: true,
      reused: true,
      replacedProvisional: {
        deviceHashes: [DEV_1],
        normalizedEmailHashes: [EMAIL_1],
      },
    });

    // Provisional reuse with same checkInRequestId ALSO returns pending stale cleanup
    const { txn: provTxn } = makeTxn({
      'cust:e1:cust-2': {
        ...expiredProvisional,
        customerId: 'cust-2',
        deviceHash: DEV_2,
        normalizedEmailHash: EMAIL_2,
        staleDeviceHashes: [DEV_1],
        staleEmailHashes: [EMAIL_1],
        checkInRequestId: 'prov-retry-req',
        provisional: true,
        provisionalExpiresAtMs: 99_000,
      },
    });
    const provRetry = await handleCustomerAdmissionInTxn(
      provTxn,
      {
        kind: 'customer_admission',
        key: 'cust:e1:cust-2',
        record: {
          admissionId: '33333333-3333-4333-8333-333333333333',
          customerId: 'cust-2',
          userId: 'user-2',
          deviceHash: DEV_2,
          normalizedEmailHash: EMAIL_2,
          checkInRequestId: 'prov-retry-req',
          admittedAtMs: 45_000,
          provisional: true,
          provisionalExpiresAtMs: 75_000,
        },
      },
      99_000,
      bump
    );
    expect(provRetry.outcome).toMatchObject({
      ok: true,
      reused: true,
      replacedProvisional: {
        deviceHashes: [DEV_1],
        normalizedEmailHashes: [EMAIL_1],
      },
    });
  });
});
