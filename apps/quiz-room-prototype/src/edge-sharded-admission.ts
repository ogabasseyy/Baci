import { z } from 'zod';
import { type QuizControlStateSnapshot, QuizRoomError } from './contracts';
import { sha256Hex } from './crypto';
import type { EdgeShardClaimRequest } from './edge-admission-store';

const CONTROL_STATE_CACHE_TTL_MS = 5_000;

interface CachedControlState {
  snapshot: QuizControlStateSnapshot;
  fetchedAtMs: number;
}

const controlStateCache = new Map<string, CachedControlState>();

export function resetEdgeControlStateCacheForTests(): void {
  controlStateCache.clear();
}

const edgeAdmissionSyncBodySchema = z.object({
  eventId: z.string().trim().uuid(),
  merchantId: z.string().trim().uuid(),
  customerId: z.string().trim().min(1).max(128),
  userId: z.string().trim().min(1).max(128),
  admissionId: z.string().trim().uuid(),
  deviceHash: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{64}$/i),
  checkInRequestId: z.string().trim().uuid(),
  normalizedEmailHash: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{64}$/i)
    .optional(),
});

function deterministicUuidFromHex(hex64: string): string {
  const h = hex64.slice(0, 32).toLowerCase();
  const variantNibble = (
    (Number.parseInt(h[16] ?? '8', 16) & 0x3) |
    0x8
  ).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variantNibble}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function postShardClaim(
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  shardName: string,
  claim: EdgeShardClaimRequest
): Promise<{ admissionId?: string; reused?: boolean }> {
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
  return (await res.json()) as { admissionId?: string; reused?: boolean };
}

async function readCachedControlState(
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  eventId: string,
  nowMs: number
): Promise<QuizControlStateSnapshot> {
  const cached = controlStateCache.get(eventId);
  if (cached && nowMs - cached.fetchedAtMs < CONTROL_STATE_CACHE_TTL_MS) {
    return cached.snapshot;
  }
  let res: Response;
  try {
    res = await getCoordinatorStub(eventId).fetch(
      `https://coord.internal/internal/control-state?eventId=${encodeURIComponent(eventId)}`,
      { method: 'GET' }
    );
  } catch {
    throw new QuizRoomError(
      'QUIZ_CONTROL_STATE_UNAVAILABLE',
      'Authoritative quiz control state is temporarily unavailable',
      503
    );
  }
  if (!res.ok) {
    throw new QuizRoomError(
      'QUIZ_CONTROL_STATE_UNAVAILABLE',
      'Authoritative quiz control state is temporarily unavailable',
      503
    );
  }
  const snapshot = (await res.json()) as QuizControlStateSnapshot;
  controlStateCache.set(eventId, { snapshot, fetchedAtMs: nowMs });
  return snapshot;
}

/**
 * Enforces cancellation/deletion/blocking (via 5s isolate-cached control state)
 * and atomically claims device, normalized-email, and customer admission keys
 * across 256-way sharded DOs so live events never bottleneck on 1 hot DO.
 */
export async function admitAcrossShardedEdgeStores(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  eventId: string;
  merchantId: string;
  customerId: string;
  userId: string;
  deviceHash: string;
  checkInRequestId: string;
  normalizedEmailHash?: string;
  admissionIdOverride?: string;
  skipControlStateCheck?: boolean;
  nowMs: number;
}): Promise<{ admissionId: string; reused: boolean }> {
  if (!params.skipControlStateCheck) {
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

  const custHash = await sha256Hex(`${params.eventId}:${params.customerId}`);
  const admissionId =
    params.admissionIdOverride ?? deterministicUuidFromHex(custHash);

  const checks: Promise<unknown>[] = [
    postShardClaim(
      params.getCoordinatorStub,
      `edge-adm-dev:${params.eventId}:${params.deviceHash.slice(0, 2)}`,
      {
        kind: 'unique_owner',
        key: `dev:${params.eventId}:${params.deviceHash}`,
        ownerId: params.customerId,
        conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
        conflictMessage:
          'This device is already registered to another player for this quiz',
      }
    ),
  ];
  if (params.normalizedEmailHash) {
    checks.push(
      postShardClaim(
        params.getCoordinatorStub,
        `edge-adm-email:${params.eventId}:${params.normalizedEmailHash.slice(0, 2)}`,
        {
          kind: 'unique_owner',
          key: `email:${params.eventId}:${params.normalizedEmailHash}`,
          ownerId: params.customerId,
          conflictCode: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
          conflictMessage:
            'An account with this email is already admitted to this quiz',
        }
      )
    );
  }
  await Promise.all(checks);

  const custClaim = await postShardClaim(
    params.getCoordinatorStub,
    `edge-adm-cust:${params.eventId}:${custHash.slice(0, 2)}`,
    {
      kind: 'customer_admission',
      key: `cust:${params.eventId}:${params.customerId}`,
      record: {
        admissionId,
        customerId: params.customerId,
        userId: params.userId,
        deviceHash: params.deviceHash,
        ...(params.normalizedEmailHash
          ? { normalizedEmailHash: params.normalizedEmailHash }
          : {}),
        checkInRequestId: params.checkInRequestId,
        admittedAtMs: params.nowMs,
      },
    }
  );
  return {
    admissionId: custClaim.admissionId ?? admissionId,
    reused: Boolean(custClaim.reused),
  };
}

export async function handleEdgeAdmissionSyncPost(
  rawBody: unknown,
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  jsonResponse: (data: unknown, status?: number) => Response
): Promise<Response> {
  const parsed = edgeAdmissionSyncBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'Invalid edge admission sync payload',
      400
    );
  }
  const result = await admitAcrossShardedEdgeStores({
    getCoordinatorStub,
    eventId: parsed.data.eventId,
    merchantId: parsed.data.merchantId,
    customerId: parsed.data.customerId,
    userId: parsed.data.userId,
    deviceHash: parsed.data.deviceHash,
    checkInRequestId: parsed.data.checkInRequestId,
    normalizedEmailHash: parsed.data.normalizedEmailHash,
    admissionIdOverride: parsed.data.admissionId,
    skipControlStateCheck: true,
    nowMs: Date.now(),
  });
  return jsonResponse({ ok: true, ...result });
}

export function invalidateEdgeControlStateCache(eventId: string): void {
  controlStateCache.delete(eventId);
}

export { purgeDeletedCustomersFromAdmissionShards } from './edge-admission-purge';
