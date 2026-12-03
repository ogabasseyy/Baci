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
 */
export async function reindexCustomerEmailInShards(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  eventId: string;
  customerId: string;
  normalizedEmailHash?: string;
  clearEmailHash?: string;
  fenceRevisionId?: string;
  rollbackFenceRevisionId?: string;
  retentionExpiresAtMs: number;
}): Promise<{ updated: boolean }> {
  const eventId = params.eventId.toLowerCase();
  const custHash = await sha256Hex(`${eventId}:${params.customerId}`);
  const custShard = `edge-adm-cust:${eventId}:${custHash.slice(0, 2)}`;
  const custKey = `cust:${eventId}:${params.customerId}`;
  const fenceKey = `email_fence:${eventId}:${params.customerId}`;
  if (params.rollbackFenceRevisionId) {
    await postShardClaim(params.getCoordinatorStub, custShard, {
      kind: 'email_fence',
      key: fenceKey,
      rollbackRevisionId: params.rollbackFenceRevisionId,
      normalizedEmailHash: '',
      retentionExpiresAtMs: params.retentionExpiresAtMs,
    });
    return { updated: false };
  }
  const writeFence = (requireAbsent: boolean) =>
    postShardClaim(params.getCoordinatorStub, custShard, {
      kind: 'email_fence',
      key: fenceKey,
      ...(requireAbsent ? { customerKey: custKey } : {}),
      revisionId: params.fenceRevisionId ?? crypto.randomUUID(),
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
    await writeFence(true);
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
        await writeFence(true);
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
  const reindexAttemptId = crypto.randomUUID();
  const newEmailShard = params.normalizedEmailHash
    ? `edge-adm-email:${eventId}:${params.normalizedEmailHash.slice(0, 2)}`
    : null;
  const newEmailKey = params.normalizedEmailHash
    ? `email:${eventId}:${params.normalizedEmailHash}`
    : null;

  let newEmailCreated = false;
  if (newEmailShard && newEmailKey) {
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
        provisionalExpiresAtMs: nowMs + 30_000,
        checkInRequestId: reindexAttemptId,
        nowMs,
        retentionExpiresAtMs: params.retentionExpiresAtMs,
      }
    );
    newEmailCreated = Boolean(claim.created);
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
  await writeFence(false).catch(() => undefined);
  return { updated: true };
}
