import { z } from 'zod';
import { QuizRoomError } from './contracts';
import { sha256Hex } from './crypto';
import { rollbackShardOwner } from './edge-admission-purge';
import {
  finalizeOriginAdmissionInShards,
  readCommittedCustomerAdmissionWithRetry,
  releaseOriginAdmissionFromShards,
} from './edge-admission-release';
import type { EdgeShardClaimRequest } from './edge-admission-store';
import {
  invalidateEdgeControlStateCache,
  readCachedControlState,
  resetEdgeControlStateCacheForTests,
} from './edge-control-state-cache';

export { purgeDeletedCustomersFromAdmissionShards } from './edge-admission-purge';
export { invalidateEdgeControlStateCache, resetEdgeControlStateCacheForTests };

const PROVISIONAL_TTL_MS = 30_000;

const edgeAdmissionSyncBodySchema = z.object({
  eventId: z.string().trim().uuid(),
  merchantId: z.string().trim().uuid(),
  customerId: z.string().trim().min(1).max(128),
  userId: z.string().trim().min(1).max(128),
  admissionId: z.string().trim().uuid().optional(),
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
  retentionExpiresAtMs: z.number().finite().positive().optional(),
  provisional: z.boolean().optional(),
});

const edgeAdmissionReleaseBodySchema = z.object({
  action: z.literal('release'),
  eventId: z.string().trim().uuid(),
  customerId: z.string().trim().min(1).max(128),
  checkInRequestId: z.string().trim().uuid(),
});

const edgeAdmissionFinalizeBodySchema = z.object({
  action: z.literal('finalize'),
  eventId: z.string().trim().uuid(),
  customerId: z.string().trim().min(1).max(128),
  checkInRequestId: z.string().trim().uuid(),
  admissionId: z.string().trim().uuid(),
  retentionExpiresAtMs: z.number().finite().positive(),
});

function deterministicUuidFromHex(hex64: string): string {
  const h = hex64.slice(0, 32).toLowerCase();
  const v = ((Number.parseInt(h[16] ?? '8', 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${v}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function postShardClaim(
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  shardName: string,
  claim: EdgeShardClaimRequest
): Promise<{ created?: boolean; admissionId?: string; reused?: boolean }> {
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
  return (await res.json()) as {
    created?: boolean;
    admissionId?: string;
    reused?: boolean;
  };
}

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
  retentionExpiresAtMs?: number;
  provisional?: boolean;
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
  const custShard = `edge-adm-cust:${params.eventId}:${custHash.slice(0, 2)}`;
  const custKey = `cust:${params.eventId}:${params.customerId}`;
  const devShard = `edge-adm-dev:${params.eventId}:${params.deviceHash.slice(0, 2)}`;
  const devKey = `dev:${params.eventId}:${params.deviceHash}`;
  const emailShard = params.normalizedEmailHash
    ? `edge-adm-email:${params.eventId}:${params.normalizedEmailHash.slice(0, 2)}`
    : null;
  const emailKey = params.normalizedEmailHash
    ? `email:${params.eventId}:${params.normalizedEmailHash}`
    : null;

  const devClaim = await postShardClaim(params.getCoordinatorStub, devShard, {
    kind: 'unique_owner',
    key: devKey,
    ownerId: params.customerId,
    conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
    conflictMessage:
      'This device is already registered to another player for this quiz',
    retentionExpiresAtMs: params.retentionExpiresAtMs,
  });

  let emailCreated = false;
  try {
    if (emailShard && emailKey) {
      const emailClaim = await postShardClaim(
        params.getCoordinatorStub,
        emailShard,
        {
          kind: 'unique_owner',
          key: emailKey,
          ownerId: params.customerId,
          conflictCode: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
          conflictMessage:
            'An account with this email is already admitted to this quiz',
          retentionExpiresAtMs: params.retentionExpiresAtMs,
        }
      );
      emailCreated = Boolean(emailClaim.created);
    }

    const custClaim = await postShardClaim(
      params.getCoordinatorStub,
      custShard,
      {
        kind: 'customer_admission',
        key: custKey,
        deletionFenceKey: `deleted_cust:${params.eventId}:${params.customerId}`,
        retentionExpiresAtMs: params.retentionExpiresAtMs,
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
          ...(params.provisional
            ? {
                provisional: true,
                provisionalExpiresAtMs: params.nowMs + PROVISIONAL_TTL_MS,
              }
            : {}),
        },
      }
    );
    return {
      admissionId: custClaim.admissionId ?? admissionId,
      reused: Boolean(custClaim.reused),
    };
  } catch (error) {
    const committed = await readCommittedCustomerAdmissionWithRetry(
      params.getCoordinatorStub,
      custShard,
      custKey
    );
    const rollbacks: Promise<void>[] = [];
    if (devClaim.created && committed?.deviceHash !== params.deviceHash) {
      rollbacks.push(
        rollbackShardOwner(
          params.getCoordinatorStub,
          devShard,
          devKey,
          params.customerId
        )
      );
    }
    const adoptedEmails = new Set<string>([
      ...(committed?.normalizedEmailHash
        ? [committed.normalizedEmailHash]
        : []),
      ...(committed?.normalizedEmailHashes ?? []),
    ]);
    if (
      emailCreated &&
      emailShard &&
      emailKey &&
      (!params.normalizedEmailHash ||
        !adoptedEmails.has(params.normalizedEmailHash))
    ) {
      rollbacks.push(
        rollbackShardOwner(
          params.getCoordinatorStub,
          emailShard,
          emailKey,
          params.customerId
        )
      );
    }
    if (rollbacks.length > 0) await Promise.all(rollbacks);
    throw error;
  }
}

export async function handleEdgeAdmissionSyncPost(
  rawBody: unknown,
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  jsonResponse: (data: unknown, status?: number) => Response
): Promise<Response> {
  const releaseParsed = edgeAdmissionReleaseBodySchema.safeParse(rawBody);
  if (releaseParsed.success) {
    const released = await releaseOriginAdmissionFromShards({
      getCoordinatorStub,
      ...releaseParsed.data,
    });
    return jsonResponse({ ok: true, ...released });
  }
  const finalizeParsed = edgeAdmissionFinalizeBodySchema.safeParse(rawBody);
  if (finalizeParsed.success) {
    const finalized = await finalizeOriginAdmissionInShards({
      getCoordinatorStub,
      ...finalizeParsed.data,
    });
    return jsonResponse({ ok: true, ...finalized });
  }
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
    ...parsed.data,
    admissionIdOverride: parsed.data.admissionId,
    skipControlStateCheck: true,
    nowMs: Date.now(),
  });
  return jsonResponse({ ok: true, ...result });
}
