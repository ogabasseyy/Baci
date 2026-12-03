import { z } from 'zod';
import { type QuizControlStateSnapshot, QuizRoomError } from './contracts';
import { rollbackShardOwner } from './edge-admission-purge';
import type { EdgeShardClaimRequest } from './edge-admission-store';

const CONTROL_STATE_CACHE_TTL_MS = 5_000;
const MAX_CONTROL_STATE_CACHE_ENTRIES = 64;

const controlStateSnapshotSchema = z.object({
  version: z.number(),
  updatedAtMs: z.number(),
  cancelledEvents: z.record(z.string(), z.unknown()),
  blockedAttemptIds: z.array(z.string()),
  blockedCustomerKeys: z.array(z.string()),
  revokedTesterKeys: z.array(z.string()),
  disqualifiedAttemptIds: z.array(z.string()),
  suppressedAttemptIds: z.array(z.string()),
  deletedCustomerIds: z.array(z.string()),
  publishedEvents: z.record(z.string(), z.unknown()),
});

interface CachedControlState {
  snapshot: QuizControlStateSnapshot;
  fetchedAtMs: number;
}

const controlStateCache = new Map<string, CachedControlState>();

export function resetEdgeControlStateCacheForTests(): void {
  controlStateCache.clear();
}

export function invalidateEdgeControlStateCache(eventId: string): void {
  controlStateCache.delete(eventId);
}

export function deterministicUuidFromHex(hex64: string): string {
  const h = hex64.slice(0, 32).toLowerCase();
  const v = ((Number.parseInt(h[16] ?? '8', 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${v}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function postShardClaim(
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  shardName: string,
  claim: EdgeShardClaimRequest
): Promise<{
  created?: boolean;
  admissionId?: string;
  reused?: boolean;
  previousProvisional?: {
    ownerId: string;
    provisionalExpiresAtMs?: number;
    checkInRequestId?: string;
  };
  replacedProvisional?: {
    deviceHashes: string[];
    normalizedEmailHashes: string[];
    replacedRequestId?: string;
  };
}> {
  const res = await getCoordinatorStub(shardName).fetch(
    'https://coord.internal/internal/edge-claim',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(claim),
    }
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as {
      code?: string;
      error?: string;
    } | null;
    throw new QuizRoomError(
      err?.code || 'QUIZ_ADMISSION_UNAVAILABLE',
      err?.error || 'Unable to verify edge admission',
      res.status >= 400 ? res.status : 503
    );
  }
  const data = (await res.json().catch(() => null)) as {
    ok?: unknown;
    created?: unknown;
    admissionId?: unknown;
    reused?: unknown;
    previousProvisional?: {
      ownerId: string;
      provisionalExpiresAtMs?: number;
      checkInRequestId?: string;
    };
    replacedProvisional?: {
      deviceHashes: string[];
      normalizedEmailHashes: string[];
    };
  } | null;
  const validKind =
    claim.kind === 'customer_admission'
      ? typeof data?.admissionId === 'string' &&
        typeof data.reused === 'boolean'
      : claim.kind === 'unique_owner' ||
          claim.kind === 'single_use' ||
          claim.kind === 'deletion_fence'
        ? typeof data?.created === 'boolean'
        : true;
  if (data?.ok !== true || !validKind) {
    throw new QuizRoomError(
      'QUIZ_ADMISSION_UNAVAILABLE',
      'Shard claim endpoint returned an invalid response',
      502
    );
  }
  return {
    ...(typeof data.created === 'boolean' ? { created: data.created } : {}),
    ...(typeof data.admissionId === 'string'
      ? { admissionId: data.admissionId }
      : {}),
    ...(typeof data.reused === 'boolean' ? { reused: data.reused } : {}),
    ...(data.previousProvisional
      ? { previousProvisional: data.previousProvisional }
      : {}),
    ...(data.replacedProvisional
      ? { replacedProvisional: data.replacedProvisional }
      : {}),
  };
}

export async function readCachedControlState(
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  eventId: string,
  nowMs: number
): Promise<QuizControlStateSnapshot> {
  const cached = controlStateCache.get(eventId);
  if (cached && nowMs - cached.fetchedAtMs < CONTROL_STATE_CACHE_TTL_MS) {
    return cached.snapshot;
  }
  if (cached) controlStateCache.delete(eventId);
  const res = await getCoordinatorStub(eventId)
    .fetch(
      `https://coord.internal/internal/control-state?eventId=${encodeURIComponent(eventId)}`,
      { method: 'GET' }
    )
    .catch(() => null);
  if (!res?.ok) {
    throw new QuizRoomError(
      'QUIZ_CONTROL_STATE_UNAVAILABLE',
      'Authoritative quiz control state is temporarily unavailable',
      503
    );
  }
  const rawSnapshot = await res.json().catch(() => null);
  const parsedSnapshot = controlStateSnapshotSchema.safeParse(rawSnapshot);
  if (!parsedSnapshot.success) {
    throw new QuizRoomError(
      'QUIZ_CONTROL_STATE_UNAVAILABLE',
      'Authoritative quiz control state response was invalid',
      503
    );
  }
  const snapshot = parsedSnapshot.data as QuizControlStateSnapshot;
  for (const [k, v] of controlStateCache) {
    if (nowMs - v.fetchedAtMs >= CONTROL_STATE_CACHE_TTL_MS) {
      controlStateCache.delete(k);
    }
  }
  while (controlStateCache.size >= MAX_CONTROL_STATE_CACHE_ENTRIES) {
    const oldestKey = controlStateCache.keys().next().value;
    if (oldestKey === undefined) break;
    controlStateCache.delete(oldestKey);
  }
  controlStateCache.set(eventId, { snapshot, fetchedAtMs: nowMs });
  return snapshot;
}

export async function assertEdgeControlStateEligible(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  eventId: string;
  merchantId: string;
  customerId: string;
  nowMs: number;
}): Promise<void> {
  const control = await readCachedControlState(
    params.getCoordinatorStub,
    params.eventId,
    params.nowMs
  );
  if (
    control?.cancelledEvents &&
    Object.hasOwn(control.cancelledEvents, params.eventId)
  ) {
    throw new QuizRoomError(
      'QUIZ_EVENT_CANCELLED',
      'This quiz has been cancelled',
      409
    );
  }
  const eventCustomerKey = `${params.eventId}:${params.customerId}`;
  const merchantCustomerKey = `${params.merchantId}:${params.customerId}`;
  if (
    control?.deletedCustomerIds?.includes(params.customerId) ||
    control?.blockedCustomerKeys?.includes(eventCustomerKey) ||
    control?.blockedCustomerKeys?.includes(params.customerId) ||
    control?.blockedCustomerKeys?.includes(merchantCustomerKey)
  ) {
    throw new QuizRoomError(
      'QUIZ_CUSTOMER_DELETED',
      'Account is no longer eligible for this quiz',
      403
    );
  }
}

export async function cleanupReplacedProvisionalClaims(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  eventId: string;
  customerId: string;
  currentDeviceHash: string;
  currentEmailHash?: string;
  replaced: {
    deviceHashes: string[];
    normalizedEmailHashes: string[];
    replacedRequestId?: string;
  };
}): Promise<void> {
  const cleanups: Promise<void>[] = [];
  const gen = params.replaced.replacedRequestId;
  for (const oldDevice of params.replaced.deviceHashes) {
    if (oldDevice && oldDevice !== params.currentDeviceHash) {
      cleanups.push(
        rollbackShardOwner(
          params.getCoordinatorStub,
          `edge-adm-dev:${params.eventId}:${oldDevice.slice(0, 2)}`,
          `dev:${params.eventId}:${oldDevice}`,
          params.customerId,
          gen
        )
      );
    }
  }
  for (const oldEmail of params.replaced.normalizedEmailHashes) {
    if (oldEmail && oldEmail !== params.currentEmailHash) {
      cleanups.push(
        rollbackShardOwner(
          params.getCoordinatorStub,
          `edge-adm-email:${params.eventId}:${oldEmail.slice(0, 2)}`,
          `email:${params.eventId}:${oldEmail}`,
          params.customerId,
          gen
        )
      );
    }
  }
  if (cleanups.length > 0) await Promise.all(cleanups);
}
