import type { QuizControlStateSnapshot } from './contracts';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { sha256Hex } from './crypto';

export interface EdgeAdmissionRequest {
  eventId: string;
  merchantId: string;
  customerId: string;
  userId: string;
  deviceHash: string;
  checkInRequestId: string;
  normalizedEmailHash?: string;
  maxEntrants?: number | null;
  attestationNonce?: string;
  nowMs?: number;
}

export interface StoredEdgeAdmission {
  admissionId: string;
  customerId: string;
  userId: string;
  deviceHash: string;
  normalizedEmailHash?: string;
  checkInRequestId: string;
  admittedAtMs: number;
}

export type EdgeAdmissionOutcome =
  | { ok: true; admissionId: string; reused: boolean }
  | { ok: false; code: string; error: string; status: number };

export type EdgeShardClaimRequest =
  | {
      kind: 'unique_owner';
      key: string;
      ownerId: string;
      conflictCode: string;
      conflictMessage: string;
      retentionExpiresAtMs?: number;
    }
  | {
      kind: 'single_use';
      key: string;
      nowMs: number;
      conflictCode: string;
      conflictMessage: string;
      retentionExpiresAtMs?: number;
    }
  | {
      kind: 'customer_admission';
      key: string;
      record: StoredEdgeAdmission;
      retentionExpiresAtMs?: number;
    };

export type EdgeShardClaimOutcome =
  | { ok: true; created?: boolean; admissionId?: string; reused?: boolean }
  | { ok: false; code: string; error: string; status: number };

function deterministicUuidFromHex(hex64: string): string {
  const h = hex64.slice(0, 32).toLowerCase();
  const variantNibble = (
    (Number.parseInt(h[16] ?? '8', 16) & 0x3) |
    0x8
  ).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variantNibble}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function runAtomic<T>(
  storage: CoordinatorEdgeStorageLike,
  fn: (
    txn: Pick<CoordinatorEdgeStorageLike, 'get' | 'put' | 'delete'>
  ) => Promise<T>
): Promise<T> {
  if (typeof storage.transaction === 'function') {
    return storage.transaction(fn);
  }
  return fn(storage);
}

import {
  DEFAULT_EDGE_CLAIM_RETENTION_MS,
  purgeAtomicKeyInShard,
  scheduleShardRetentionAlarm,
} from './edge-admission-purge';

export { purgeAtomicKeyInShard };

/**
 * Atomic sharded DO claim used across 256-way sharded DOs (`edge-adm-dev:*`,
 * `edge-adm-email:*`, `edge-adm-cust:*`, `edge-att-*`) so live check-ins never
 * funnel through a single hot coordinator object and never interleave reads/writes.
 */
export async function claimAtomicKeyInShard(
  storage: CoordinatorEdgeStorageLike,
  req: EdgeShardClaimRequest
): Promise<EdgeShardClaimOutcome> {
  const outcome = await runAtomic<EdgeShardClaimOutcome>(
    storage,
    async (txn) => {
      if (req.kind === 'unique_owner') {
        const existingOwner = await txn.get<string>(req.key);
        if (existingOwner && existingOwner !== req.ownerId) {
          return {
            ok: false,
            code: req.conflictCode,
            error: req.conflictMessage,
            status: 409,
          };
        }
        if (!existingOwner) {
          await txn.put(req.key, req.ownerId);
          return { ok: true, created: true };
        }
        return { ok: true, created: false };
      }

      if (req.kind === 'single_use') {
        const existing = await txn.get<number>(req.key);
        if (existing !== undefined) {
          return {
            ok: false,
            code: req.conflictCode,
            error: req.conflictMessage,
            status: 403,
          };
        }
        await txn.put(req.key, req.nowMs);
        return { ok: true };
      }

      // Single-admission-per-customer-per-event parity with `check_in_quiz_event_v2`
      // (lines 307-330): any repeat check-in by the same customer on the same device
      // returns `reused: true` with the original admissionId regardless of request ID.
      const existing = await txn.get<StoredEdgeAdmission>(req.key);
      if (existing) {
        if (existing.deviceHash !== req.record.deviceHash) {
          return {
            ok: false,
            code: 'QUIZ_DEVICE_BINDING_CONFLICT',
            error: 'This account is already checked in on another device',
            status: 409,
          };
        }
        return { ok: true, admissionId: existing.admissionId, reused: true };
      }
      await txn.put(req.key, req.record);
      return { ok: true, admissionId: req.record.admissionId, reused: false };
    }
  );
  if (outcome.ok) {
    const baseMs =
      req.kind === 'single_use'
        ? req.nowMs
        : req.kind === 'customer_admission'
          ? req.record.admittedAtMs
          : Date.now();
    const minRet = baseMs + DEFAULT_EDGE_CLAIM_RETENTION_MS;
    const retAt =
      typeof req.retentionExpiresAtMs === 'number' &&
      Number.isFinite(req.retentionExpiresAtMs)
        ? Math.max(req.retentionExpiresAtMs, minRet)
        : minRet;
    await scheduleShardRetentionAlarm(storage, retAt);
  }
  return outcome;
}

/**
 * Atomic per-event Durable Object admission gate executed inside a storage transaction.
 * Pre-computes all SHA-256 digests before entering the transaction so no non-storage
 * awaits occur during the read-modify-write critical section.
 */
export async function admitEdgePlayerInCoordinator(params: {
  storage: CoordinatorEdgeStorageLike;
  controlState: QuizControlStateSnapshot | null;
  input: EdgeAdmissionRequest;
}): Promise<EdgeAdmissionOutcome> {
  const { storage, controlState, input } = params;
  const nowMs = input.nowMs ?? Date.now();

  if (
    controlState?.cancelledEvents &&
    Object.hasOwn(controlState.cancelledEvents, input.eventId)
  ) {
    return {
      ok: false,
      code: 'QUIZ_EVENT_CANCELLED',
      error: 'This quiz has been cancelled',
      status: 409,
    };
  }

  const eventCustomerKey = `${input.eventId}:${input.customerId}`;
  const merchantCustomerKey = `${input.merchantId}:${input.customerId}`;
  if (
    controlState?.deletedCustomerIds.includes(input.customerId) ||
    controlState?.blockedCustomerKeys.includes(eventCustomerKey) ||
    controlState?.blockedCustomerKeys.includes(input.customerId) ||
    controlState?.blockedCustomerKeys.includes(merchantCustomerKey)
  ) {
    return {
      ok: false,
      code: 'QUIZ_CUSTOMER_DELETED',
      error: 'Account is no longer eligible for this quiz',
      status: 403,
    };
  }

  const admissionId = deterministicUuidFromHex(
    await sha256Hex(`${input.eventId}:${input.customerId}`)
  );
  const nonceKey = input.attestationNonce
    ? `edge_att_nonce:${await sha256Hex(input.attestationNonce)}`
    : null;
  const customerKey = `edge_adm:cust:${input.eventId}:${input.customerId}`;
  const deviceKey = `edge_adm:dev:${input.eventId}:${input.deviceHash}`;
  const emailKey = input.normalizedEmailHash
    ? `edge_adm:email:${input.eventId}:${input.normalizedEmailHash}`
    : null;
  const countKey = `edge_adm:count:${input.eventId}`;

  return runAtomic(storage, async (txn) => {
    const existing = await txn.get<StoredEdgeAdmission>(customerKey);
    if (existing) {
      if (existing.deviceHash !== input.deviceHash) {
        return {
          ok: false,
          code: 'QUIZ_DEVICE_BINDING_CONFLICT',
          error: 'This account is already checked in on another device',
          status: 409,
        };
      }
      return { ok: true, admissionId: existing.admissionId, reused: true };
    }
    if (nonceKey && (await txn.get<number>(nonceKey)) !== undefined) {
      return {
        ok: false,
        code: 'QUIZ_APP_ATTESTATION_REQUIRED',
        error: 'Attestation challenge nonce has already been used',
        status: 403,
      };
    }
    const deviceOwner = await txn.get<string>(deviceKey);
    if (deviceOwner && deviceOwner !== input.customerId) {
      return {
        ok: false,
        code: 'QUIZ_DEVICE_LIMIT_REACHED',
        error:
          'This device is already registered to another player for this quiz',
        status: 409,
      };
    }
    if (emailKey) {
      const emailOwner = await txn.get<string>(emailKey);
      if (emailOwner && emailOwner !== input.customerId) {
        return {
          ok: false,
          code: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
          error: 'An account with this email is already admitted to this quiz',
          status: 409,
        };
      }
    }
    const currentCount = (await txn.get<number>(countKey)) ?? 0;
    if (
      typeof input.maxEntrants === 'number' &&
      Number.isInteger(input.maxEntrants) &&
      input.maxEntrants >= 1 &&
      currentCount >= input.maxEntrants
    ) {
      return {
        ok: false,
        code: 'QUIZ_EVENT_ENTRANT_CAP_REACHED',
        error: 'This quiz has reached its entrant limit',
        status: 409,
      };
    }

    const record: StoredEdgeAdmission = {
      admissionId,
      customerId: input.customerId,
      userId: input.userId,
      deviceHash: input.deviceHash,
      ...(input.normalizedEmailHash
        ? { normalizedEmailHash: input.normalizedEmailHash }
        : {}),
      checkInRequestId: input.checkInRequestId,
      admittedAtMs: nowMs,
    };
    if (nonceKey) await txn.put(nonceKey, nowMs);
    await txn.put(customerKey, record);
    await txn.put(deviceKey, input.customerId);
    if (emailKey) await txn.put(emailKey, input.customerId);
    await txn.put(countKey, currentCount + 1);

    return { ok: true, admissionId, reused: false };
  });
}
