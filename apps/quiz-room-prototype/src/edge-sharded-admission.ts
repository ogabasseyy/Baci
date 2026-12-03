import { z } from 'zod';
import { QuizRoomError } from './contracts';
import { sha256Hex } from './crypto';
import { rollbackShardOwner } from './edge-admission-purge';
import {
  cleanupReplacedProvisionalClaims,
  finalizeOriginAdmissionInShards,
  readCommittedCustomerAdmissionWithRetry,
  reindexCustomerEmailInShards,
  releaseOriginAdmissionFromShards,
} from './edge-admission-release';
import {
  assertEdgeControlStateEligible,
  deterministicUuidFromHex,
  invalidateEdgeControlStateCache,
  postShardClaim,
  resetEdgeControlStateCacheForTests,
} from './edge-control-state-cache';

export { purgeDeletedCustomersFromAdmissionShards } from './edge-admission-purge';
export {
  invalidateEdgeControlStateCache,
  postShardClaim,
  resetEdgeControlStateCacheForTests,
};

const PROVISIONAL_TTL_MS = 30_000;

const hex64 = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{64}$/i);

const edgeAdmissionSyncBodySchema = z.object({
  eventId: z.string().trim().uuid(),
  merchantId: z.string().trim().uuid(),
  customerId: z.string().trim().min(1).max(128),
  userId: z.string().trim().min(1).max(128),
  admissionId: z.string().trim().uuid().optional(),
  deviceHash: hex64,
  checkInRequestId: z.string().trim().uuid(),
  normalizedEmailHash: hex64.optional(),
  clearEmailHash: hex64.optional(),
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
  admissionId: z.string().trim().uuid().optional(),
  deviceHash: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{64}$/i)
    .optional(),
  retentionExpiresAtMs: z.number().finite().positive(),
});

export async function admitAcrossShardedEdgeStores(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  eventId: string;
  merchantId: string;
  customerId: string;
  userId: string;
  deviceHash: string;
  checkInRequestId: string;
  normalizedEmailHash?: string;
  clearEmailHash?: string;
  admissionIdOverride?: string;
  retentionExpiresAtMs?: number;
  provisional?: boolean;
  skipControlStateCheck?: boolean;
  nowMs: number;
}): Promise<{ admissionId: string; reused: boolean }> {
  if (!params.skipControlStateCheck) {
    await assertEdgeControlStateEligible({
      getCoordinatorStub: params.getCoordinatorStub,
      eventId: params.eventId,
      merchantId: params.merchantId,
      customerId: params.customerId,
      nowMs: params.nowMs,
    });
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

  const provOpts = {
    provisionalExpiresAtMs: params.nowMs + PROVISIONAL_TTL_MS,
    checkInRequestId: params.checkInRequestId,
    nowMs: params.nowMs,
  };
  const devBase = {
    kind: 'unique_owner' as const,
    key: devKey,
    ownerId: params.customerId,
    conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
    conflictMessage:
      'This device is already registered to another player for this quiz',
    retentionExpiresAtMs: params.retentionExpiresAtMs,
  };
  const devClaim = await postShardClaim(params.getCoordinatorStub, devShard, {
    ...devBase,
    ...provOpts,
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
          ...provOpts,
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
        emailFenceKey: `email_fence:${params.eventId}:${params.customerId}`,
        clearEmailHash: params.clearEmailHash,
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
          provisional: true,
          provisionalExpiresAtMs: params.nowMs + PROVISIONAL_TTL_MS,
        },
      }
    );
    if (!params.provisional) {
      await finalizeOriginAdmissionInShards({
        getCoordinatorStub: params.getCoordinatorStub,
        eventId: params.eventId,
        customerId: params.customerId,
        checkInRequestId: params.checkInRequestId,
        admissionId: custClaim.admissionId ?? admissionId,
        deviceHash: params.deviceHash,
        retentionExpiresAtMs:
          params.retentionExpiresAtMs ?? params.nowMs + 7 * 24 * 60 * 60 * 1000,
      });
    }
    if (custClaim.replacedProvisional) {
      await cleanupReplacedProvisionalClaims({
        getCoordinatorStub: params.getCoordinatorStub,
        eventId: params.eventId,
        customerId: params.customerId,
        currentDeviceHash: params.deviceHash,
        currentEmailHash: params.normalizedEmailHash,
        replaced: custClaim.replacedProvisional,
      });
    }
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
          params.customerId,
          params.checkInRequestId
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
          params.customerId,
          params.checkInRequestId
        )
      );
    }
    if (rollbacks.length > 0) await Promise.all(rollbacks);
    throw error;
  }
}

const edgeAdmissionReindexEmailBodySchema = z.object({
  action: z.literal('reindex_email'),
  eventId: z.string().trim().uuid(),
  customerId: z.string().trim().min(1).max(128),
  normalizedEmailHash: hex64.optional(),
  clearEmailHash: hex64.optional(),
  fenceRevisionId: z.string().trim().min(1).max(128).optional(),
  rollbackFenceRevisionId: z.string().trim().min(1).max(128).optional(),
  retentionExpiresAtMs: z.number().finite().positive(),
});

export async function handleEdgeAdmissionSyncPost(
  rawBody: unknown,
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  jsonResponse: (data: unknown, status?: number) => Response
): Promise<Response> {
  const reindexParsed = edgeAdmissionReindexEmailBodySchema.safeParse(rawBody);
  if (reindexParsed.success) {
    const res = await reindexCustomerEmailInShards({
      getCoordinatorStub,
      ...reindexParsed.data,
    });
    return jsonResponse({ ok: true, ...res });
  }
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
    throw new QuizRoomError('QUIZ_INVALID_INPUT', 'Invalid sync payload', 400);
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
