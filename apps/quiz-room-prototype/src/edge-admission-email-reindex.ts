import { z } from 'zod';
import { QuizRoomError } from './contracts';
import { sha256Hex } from './crypto';
import { rollbackShardOwner } from './edge-admission-purge';
import {
  readCommittedCustomerAdmissionWithRetry,
  releaseOriginAdmissionFromShards,
} from './edge-admission-release';
import { postShardClaim } from './edge-control-state-cache';

/**
 * Reindexes a customer's email owner shards for a single event on edge, covering
 * both origin-synced and edge-only committed admissions stored in Durable Objects.
 * Supports two-phase staging (`stageOnly: true`) + `commitFenceRevisionId` /
 * `rollbackFenceRevisionId` so rejected profile edits leave zero permanent claims.
 */
export async function reindexCustomerEmailInShards(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  eventId: string;
  customerId: string;
  normalizedEmailHash?: string;
  clearEmailHash?: string;
  fenceRevisionId?: string;
  stageOnly?: boolean;
  commitFenceRevisionId?: string;
  rollbackFenceRevisionId?: string;
  retentionExpiresAtMs: number;
}): Promise<{ updated: boolean }> {
  const eventId = params.eventId.toLowerCase();
  const custHash = await sha256Hex(`${eventId}:${params.customerId}`);
  const custShard = `edge-adm-cust:${eventId}:${custHash.slice(0, 2)}`;
  const custKey = `cust:${eventId}:${params.customerId}`;
  const fenceKey = `email_fence:${eventId}:${params.customerId}`;
  const newEmailShard = params.normalizedEmailHash
    ? `edge-adm-email:${eventId}:${params.normalizedEmailHash.slice(0, 2)}`
    : null;
  const newEmailKey = params.normalizedEmailHash
    ? `email:${eventId}:${params.normalizedEmailHash}`
    : null;

  if (params.rollbackFenceRevisionId) {
    await postShardClaim(params.getCoordinatorStub, custShard, {
      kind: 'email_fence',
      key: fenceKey,
      rollbackRevisionId: params.rollbackFenceRevisionId,
      normalizedEmailHash: '',
      retentionExpiresAtMs: params.retentionExpiresAtMs,
    });
    if (newEmailShard && newEmailKey) {
      await rollbackShardOwner(
        params.getCoordinatorStub,
        newEmailShard,
        newEmailKey,
        params.customerId,
        params.rollbackFenceRevisionId
      ).catch(() => undefined);
    }
    return { updated: false };
  }

  const writeFence = (requireAbsent: boolean, pending: boolean) =>
    postShardClaim(params.getCoordinatorStub, custShard, {
      kind: 'email_fence',
      key: fenceKey,
      ...(requireAbsent ? { customerKey: custKey } : {}),
      revisionId:
        params.commitFenceRevisionId ??
        params.fenceRevisionId ??
        crypto.randomUUID(),
      pending,
      nowMs: Date.now(),
      expiresAtMs: Date.now() + 30_000,
      normalizedEmailHash: params.normalizedEmailHash ?? '',
      retentionExpiresAtMs: params.retentionExpiresAtMs,
    });

  const existing = await readCommittedCustomerAdmissionWithRetry(
    params.getCoordinatorStub,
    custShard,
    custKey
  );
  if (!existing?.deviceHash) {
    await writeFence(!params.commitFenceRevisionId, Boolean(params.stageOnly));
    return { updated: false };
  }
  if (existing.provisional) {
    if (
      typeof existing.provisionalExpiresAtMs === 'number' &&
      existing.provisionalExpiresAtMs <= Date.now() &&
      existing.checkInRequestId
    ) {
      const released = await releaseOriginAdmissionFromShards({
        getCoordinatorStub: params.getCoordinatorStub,
        eventId,
        customerId: params.customerId,
        checkInRequestId: existing.checkInRequestId,
      });
      if (released.released) {
        await writeFence(
          !params.commitFenceRevisionId,
          Boolean(params.stageOnly)
        );
        return { updated: false };
      }
    }
    throw new QuizRoomError(
      'QUIZ_ADMISSION_CONFLICT',
      'Check-in in progress',
      409
    );
  }

  const nowMs = Date.now();
  const reindexAttemptId =
    params.commitFenceRevisionId ??
    params.fenceRevisionId ??
    crypto.randomUUID();

  let newEmailCreated = false;
  if (newEmailShard && newEmailKey && !params.commitFenceRevisionId) {
    const claim = await postShardClaim(
      params.getCoordinatorStub,
      newEmailShard,
      {
        kind: 'unique_owner',
        key: newEmailKey,
        ownerId: params.customerId,
        conflictCode: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
        conflictMessage:
          'An account with this email is already admitted to this quiz',
        // Keep staged email claims fail-closed for the full event retention
        // so a post-update commit timeout can never expose the email to another
        // customer; rejected edits still remove it via rollbackFenceRevisionId.
        provisionalExpiresAtMs: params.stageOnly
          ? params.retentionExpiresAtMs
          : nowMs + 30_000,
        checkInRequestId: reindexAttemptId,
        nowMs,
        retentionExpiresAtMs: params.retentionExpiresAtMs,
      }
    );
    newEmailCreated = Boolean(claim.created);
  }

  if (params.stageOnly) {
    try {
      await writeFence(false, true);
    } catch (error) {
      if (newEmailCreated && newEmailShard && newEmailKey) {
        await rollbackShardOwner(
          params.getCoordinatorStub,
          newEmailShard,
          newEmailKey,
          params.customerId,
          reindexAttemptId
        ).catch(() => undefined);
      }
      throw error;
    }
    return { updated: false };
  }

  try {
    await postShardClaim(params.getCoordinatorStub, custShard, {
      kind: 'customer_admission',
      key: custKey,
      deletionFenceKey: `deleted_cust:${eventId}:${params.customerId}`,
      retentionExpiresAtMs: params.retentionExpiresAtMs,
      record: {
        admissionId: existing.admissionId ?? custHash,
        customerId: params.customerId,
        userId: existing.userId ?? params.customerId,
        deviceHash: existing.deviceHash,
        ...(params.normalizedEmailHash
          ? { normalizedEmailHash: params.normalizedEmailHash }
          : {}),
        checkInRequestId: existing.checkInRequestId ?? custHash,
        admittedAtMs: nowMs,
      },
    });
  } catch (error) {
    if (newEmailCreated && newEmailShard && newEmailKey) {
      await rollbackShardOwner(
        params.getCoordinatorStub,
        newEmailShard,
        newEmailKey,
        params.customerId,
        reindexAttemptId
      ).catch(() => undefined);
    }
    throw error;
  }

  if (newEmailShard && newEmailKey) {
    let promoted = false;
    let lastError: unknown;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        await postShardClaim(params.getCoordinatorStub, newEmailShard, {
          kind: 'unique_owner',
          key: newEmailKey,
          ownerId: params.customerId,
          conflictCode: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
          conflictMessage:
            'An account with this email is already admitted to this quiz',
          requireProvisionalRequestId: reindexAttemptId,
          retentionExpiresAtMs: params.retentionExpiresAtMs,
        });
        promoted = true;
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (!promoted) throw lastError;
  }
  await writeFence(false, false).catch(() => undefined);
  return { updated: true };
}

/** Records single-use Firebase App Check token consumption in the shared edge replay ledger. */
export async function consumeAttestationTokenInShard(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  tokenHash: string;
  tokenIssuedAtMs: number;
  nowMs?: number;
}): Promise<{ consumed: true }> {
  const tokenBucket = Math.floor(params.tokenIssuedAtMs / 86_400_000);
  await postShardClaim(
    params.getCoordinatorStub,
    `edge-att-tok:${tokenBucket}:${params.tokenHash.slice(0, 2)}`,
    {
      kind: 'single_use',
      key: `att_tok:${params.tokenHash}`,
      nowMs: params.nowMs ?? Date.now(),
      conflictCode: 'QUIZ_APP_ATTESTATION_REQUIRED',
      conflictMessage: 'Limited-use App Check token has already been used',
    }
  );
  return { consumed: true };
}

const hex64 = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{64}$/i)
  .transform((s) => s.toLowerCase());
const shortId = z.string().trim().min(1).max(128);

const reindexEmailSchema = z.object({
  action: z.literal('reindex_email'),
  eventId: z.string().trim().uuid(),
  customerId: shortId,
  normalizedEmailHash: hex64.optional(),
  clearEmailHash: hex64.optional(),
  fenceRevisionId: shortId.optional(),
  stageOnly: z.boolean().optional(),
  commitFenceRevisionId: shortId.optional(),
  rollbackFenceRevisionId: shortId.optional(),
  retentionExpiresAtMs: z.number().finite().positive(),
});

const attestationTokenSchema = z.object({
  action: z.literal('consume_attestation_token'),
  tokenHash: hex64,
  tokenIssuedAtMs: z.number().finite().nonnegative(),
});

export async function tryHandleEmailOrAttestationSync(
  rawBody: unknown,
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  jsonResponse: (data: unknown, status?: number) => Response
): Promise<Response | null> {
  const att = attestationTokenSchema.safeParse(rawBody);
  if (att.success) {
    return jsonResponse({
      ok: true,
      ...(await consumeAttestationTokenInShard({
        getCoordinatorStub,
        ...att.data,
      })),
    });
  }
  const reindex = reindexEmailSchema.safeParse(rawBody);
  if (reindex.success) {
    return jsonResponse({
      ok: true,
      ...(await reindexCustomerEmailInShards({
        getCoordinatorStub,
        ...reindex.data,
      })),
    });
  }
  return null;
}
