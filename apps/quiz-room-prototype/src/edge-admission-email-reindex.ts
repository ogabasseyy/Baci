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
    // 1) Mark revision cancelled FIRST while keeping pending: true locked so
    //    neither delayed staging nor a new edit B can race cleanup.
    await postShardClaim(params.getCoordinatorStub, custShard, {
      kind: 'email_fence',
      key: fenceKey,
      rollbackRevisionId: params.rollbackFenceRevisionId,
      cancelOnly: true,
      normalizedEmailHash: '',
      retentionExpiresAtMs: params.retentionExpiresAtMs,
    });
    if (newEmailShard && newEmailKey) {
      // Do not release the pending fence or acknowledge rollback until the
      // staged email owner is confirmed deleted (throws 503 on shard outage).
      await rollbackShardOwner(
        params.getCoordinatorStub,
        newEmailShard,
        newEmailKey,
        params.customerId,
        `email-reindex:${params.rollbackFenceRevisionId}`
      );
    }
    if (params.normalizedEmailHash) {
      const existingOnRollback = await readCommittedCustomerAdmissionWithRetry(
        params.getCoordinatorStub,
        custShard,
        custKey
      ).catch(() => null);
      if (existingOnRollback?.deviceHash && !existingOnRollback.provisional) {
        await postShardClaim(params.getCoordinatorStub, custShard, {
          kind: 'customer_admission',
          key: custKey,
          clearEmailHash: params.normalizedEmailHash,
          retentionExpiresAtMs: params.retentionExpiresAtMs,
          record: {
            admissionId: existingOnRollback.admissionId ?? custHash,
            customerId: params.customerId,
            userId: existingOnRollback.userId ?? params.customerId,
            deviceHash: existingOnRollback.deviceHash,
            checkInRequestId: existingOnRollback.checkInRequestId ?? custHash,
            admittedAtMs: Date.now(),
          },
        }).catch(() => undefined);
      }
    }
    // Persist cancelled_ef_rev tombstone and release pending fence LAST.
    await postShardClaim(params.getCoordinatorStub, custShard, {
      kind: 'email_fence',
      key: fenceKey,
      rollbackRevisionId: params.rollbackFenceRevisionId,
      normalizedEmailHash: '',
      retentionExpiresAtMs: params.retentionExpiresAtMs,
    });
    return { updated: false };
  }

  const writeFence = (
    requireAbsent: boolean,
    pending: boolean,
    requirePresent = false
  ) =>
    postShardClaim(params.getCoordinatorStub, custShard, {
      kind: 'email_fence',
      key: fenceKey,
      deletionFenceKey: `deleted_cust:${eventId}:${params.customerId}`,
      ...(requireAbsent ? { customerKey: custKey } : {}),
      ...(requirePresent ? { requireCustomerKey: custKey } : {}),
      revisionId:
        params.commitFenceRevisionId ??
        params.fenceRevisionId ??
        crypto.randomUUID(),
      pending,
      nowMs: Date.now(),
      // Pending fences stay fail-closed until commit or rollback; committed
      // fences only need a 30s tail to reject in-flight pre-update check-ins.
      expiresAtMs: pending ? params.retentionExpiresAtMs : Date.now() + 30_000,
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
  const existingDeviceHash = existing.deviceHash;
  const reindexAttemptId =
    params.commitFenceRevisionId ??
    params.fenceRevisionId ??
    crypto.randomUUID();
  const ownerClaimReqId = `email-reindex:${reindexAttemptId}`;
  const upsertCustomerEmail = (stageOnly: boolean) =>
    postShardClaim(params.getCoordinatorStub, custShard, {
      kind: 'customer_admission',
      key: custKey,
      deletionFenceKey: `deleted_cust:${eventId}:${params.customerId}`,
      ...(stageOnly && params.normalizedEmailHash
        ? { stageEmailHash: params.normalizedEmailHash }
        : {}),
      retentionExpiresAtMs: params.retentionExpiresAtMs,
      record: {
        admissionId: existing.admissionId ?? custHash,
        customerId: params.customerId,
        userId: existing.userId ?? params.customerId,
        deviceHash: existingDeviceHash,
        ...(!stageOnly && params.normalizedEmailHash
          ? { normalizedEmailHash: params.normalizedEmailHash }
          : {}),
        checkInRequestId: existing.checkInRequestId ?? custHash,
        admittedAtMs: nowMs,
      },
    });
  const claimEmailOwner = (provisionalExpiresAtMs: number) =>
    newEmailShard && newEmailKey
      ? postShardClaim(params.getCoordinatorStub, newEmailShard, {
          kind: 'unique_owner',
          key: newEmailKey,
          ownerId: params.customerId,
          conflictCode: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
          conflictMessage:
            'An account with this email is already admitted to this quiz',
          provisionalExpiresAtMs,
          checkInRequestId: ownerClaimReqId,
          nowMs,
          retentionExpiresAtMs: params.retentionExpiresAtMs,
        })
      : Promise.resolve({ ok: true as const, created: false });

  const rollbackStagedEmail = () =>
    newEmailShard && newEmailKey
      ? rollbackShardOwner(
          params.getCoordinatorStub,
          newEmailShard,
          newEmailKey,
          params.customerId,
          ownerClaimReqId
        ).catch(() => undefined)
      : Promise.resolve();

  if (params.stageOnly) {
    await writeFence(false, true, true);
    await upsertCustomerEmail(true);
    let stagedClaim: { created?: boolean };
    try {
      stagedClaim = await claimEmailOwner(params.retentionExpiresAtMs);
    } catch (error) {
      const isUncertain = !(
        error instanceof QuizRoomError &&
        error.status >= 400 &&
        error.status < 500
      );
      if (isUncertain) await rollbackStagedEmail();
      throw error;
    }
    // Post-claim fence verification: if privacy purge or rollback cancelled
    // this revision while claiming newEmailShard, roll back immediately.
    try {
      await writeFence(false, true, true);
    } catch (error) {
      if (stagedClaim.created) await rollbackStagedEmail();
      throw error;
    }
    return { updated: false };
  }

  let newEmailCreated = false;
  if (!params.commitFenceRevisionId) {
    const claim = await claimEmailOwner(nowMs + 30_000);
    newEmailCreated = Boolean(claim.created);
  }

  try {
    await upsertCustomerEmail(false);
  } catch (error) {
    if (newEmailCreated) await rollbackStagedEmail();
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
          requireProvisionalRequestId: ownerClaimReqId,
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
