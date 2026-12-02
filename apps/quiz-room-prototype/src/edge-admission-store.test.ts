import { describe, expect, it } from 'vitest';
import type { QuizControlStateSnapshot } from './contracts';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { admitEdgePlayerInCoordinator } from './edge-admission-store';

function createMemoryStorage(): CoordinatorEdgeStorageLike {
  const map = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return map.get(key) as T | undefined;
    },
    async put(key: string, value: unknown) {
      map.set(key, value);
    },
    async delete(key: string) {
      return map.delete(key);
    },
    async getAlarm() {
      return null;
    },
    async setAlarm() {},
  };
}

const BASE_CONTROL: QuizControlStateSnapshot = {
  version: 1,
  updatedAtMs: 1_000,
  cancelledEvents: {},
  blockedAttemptIds: [],
  blockedCustomerKeys: [],
  revokedTesterKeys: [],
  disqualifiedAttemptIds: [],
  suppressedAttemptIds: [],
  deletedCustomerIds: [],
  publishedEvents: {},
};

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';
const REQ_1 = '33333333-3333-4333-8333-333333333333';
const REQ_2 = '44444444-4444-4444-8444-444444444444';

describe('admitEdgePlayerInCoordinator', () => {
  it('enforces cancelledEvents as a map and deleted/blocked customers', async () => {
    const storage = createMemoryStorage();
    const cancelled = await admitEdgePlayerInCoordinator({
      storage,
      controlState: {
        ...BASE_CONTROL,
        cancelledEvents: { [EVENT_ID]: { cancelledAtMs: 500 } },
      },
      input: {
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'a'.repeat(64),
        checkInRequestId: REQ_1,
      },
    });
    expect(cancelled).toMatchObject({
      ok: false,
      code: 'QUIZ_EVENT_CANCELLED',
      status: 409,
    });

    const deleted = await admitEdgePlayerInCoordinator({
      storage,
      controlState: { ...BASE_CONTROL, deletedCustomerIds: ['cust-del'] },
      input: {
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-del',
        userId: 'user-del',
        deviceHash: 'b'.repeat(64),
        checkInRequestId: REQ_1,
      },
    });
    expect(deleted).toMatchObject({
      ok: false,
      code: 'QUIZ_CUSTOMER_DELETED',
      status: 403,
    });
  });

  it('enforces idempotency, device binding, cross-account device & email caps, and nonce replay', async () => {
    const storage = createMemoryStorage();
    const first = await admitEdgePlayerInCoordinator({
      storage,
      controlState: BASE_CONTROL,
      input: {
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'd'.repeat(64),
        normalizedEmailHash: 'e'.repeat(64),
        checkInRequestId: REQ_1,
        attestationNonce: 'bqc1.nonce.1',
      },
    });
    expect(first).toMatchObject({ ok: true, reused: false });

    // Same customer + same device -> reused
    const retry = await admitEdgePlayerInCoordinator({
      storage,
      controlState: BASE_CONTROL,
      input: {
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'd'.repeat(64),
        normalizedEmailHash: 'e'.repeat(64),
        checkInRequestId: REQ_2,
      },
    });
    expect(retry).toEqual({
      ok: true,
      admissionId: first.ok ? first.admissionId : '',
      reused: true,
    });

    // Same customer + different device -> device binding conflict
    const devConflict = await admitEdgePlayerInCoordinator({
      storage,
      controlState: BASE_CONTROL,
      input: {
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-1',
        userId: 'user-1',
        deviceHash: 'f'.repeat(64),
        checkInRequestId: REQ_2,
      },
    });
    expect(devConflict).toMatchObject({
      ok: false,
      code: 'QUIZ_DEVICE_BINDING_CONFLICT',
      status: 409,
    });

    // Different customer + same device -> cross-account device limit
    const crossDev = await admitEdgePlayerInCoordinator({
      storage,
      controlState: BASE_CONTROL,
      input: {
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-2',
        userId: 'user-2',
        deviceHash: 'd'.repeat(64),
        checkInRequestId: REQ_2,
      },
    });
    expect(crossDev).toMatchObject({
      ok: false,
      code: 'QUIZ_DEVICE_LIMIT_REACHED',
      status: 409,
    });

    // Different customer + different device + same normalizedEmailHash -> email alias limit
    const crossEmail = await admitEdgePlayerInCoordinator({
      storage,
      controlState: BASE_CONTROL,
      input: {
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-3',
        userId: 'user-3',
        deviceHash: '9'.repeat(64),
        normalizedEmailHash: 'e'.repeat(64),
        checkInRequestId: REQ_2,
      },
    });
    expect(crossEmail).toMatchObject({
      ok: false,
      code: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
      status: 409,
    });

    // Different customer replaying consumed attestation nonce -> rejected
    const nonceReplay = await admitEdgePlayerInCoordinator({
      storage,
      controlState: BASE_CONTROL,
      input: {
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        customerId: 'cust-4',
        userId: 'user-4',
        deviceHash: '8'.repeat(64),
        checkInRequestId: REQ_2,
        attestationNonce: 'bqc1.nonce.1',
      },
    });
    expect(nonceReplay).toMatchObject({
      ok: false,
      code: 'QUIZ_APP_ATTESTATION_REQUIRED',
      status: 403,
    });
  });
});
