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

function deterministicUuidFromHex(hex64: string): string {
  const h = hex64.slice(0, 32).toLowerCase();
  const variantNibble = (
    (Number.parseInt(h[16] ?? '8', 16) & 0x3) |
    0x8
  ).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variantNibble}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Atomic per-event Durable Object admission gate executed inside `EventCoordinatorDO`.
 * Enforces cancellation, privacy deletion/blocking, single-use attestation nonces,
 * idempotency (`checkInRequestId`), customer device binding, normalized-email alias cap,
 * cross-account device cap, and optional `maxEntrants` cap.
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

  const merchantCustomerKey = `${input.merchantId}:${input.customerId}`;
  if (
    controlState?.deletedCustomerIds.includes(input.customerId) ||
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

  const customerKey = `edge_adm:cust:${input.eventId}:${input.customerId}`;
  const existing = await storage.get<StoredEdgeAdmission>(customerKey);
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

  if (input.attestationNonce) {
    const nonceKey = `edge_att_nonce:${await sha256Hex(input.attestationNonce)}`;
    const alreadyConsumed = await storage.get<number>(nonceKey);
    if (alreadyConsumed !== undefined) {
      return {
        ok: false,
        code: 'QUIZ_APP_ATTESTATION_REQUIRED',
        error: 'Attestation challenge nonce has already been used',
        status: 403,
      };
    }
    await storage.put(nonceKey, nowMs);
  }

  const deviceKey = `edge_adm:dev:${input.eventId}:${input.deviceHash}`;
  const deviceOwner = await storage.get<string>(deviceKey);
  if (deviceOwner && deviceOwner !== input.customerId) {
    return {
      ok: false,
      code: 'QUIZ_DEVICE_LIMIT_REACHED',
      error:
        'This device is already registered to another player for this quiz',
      status: 409,
    };
  }

  const emailKey = input.normalizedEmailHash
    ? `edge_adm:email:${input.eventId}:${input.normalizedEmailHash}`
    : null;
  if (emailKey) {
    const emailOwner = await storage.get<string>(emailKey);
    if (emailOwner && emailOwner !== input.customerId) {
      return {
        ok: false,
        code: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
        error: 'An account with this email is already admitted to this quiz',
        status: 409,
      };
    }
  }

  const countKey = `edge_adm:count:${input.eventId}`;
  const currentCount = (await storage.get<number>(countKey)) ?? 0;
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

  const admissionId = deterministicUuidFromHex(
    await sha256Hex(`${input.eventId}:${input.customerId}`)
  );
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

  await storage.put(customerKey, record);
  await storage.put(deviceKey, input.customerId);
  if (emailKey) await storage.put(emailKey, input.customerId);
  await storage.put(countKey, currentCount + 1);

  return { ok: true, admissionId, reused: false };
}
