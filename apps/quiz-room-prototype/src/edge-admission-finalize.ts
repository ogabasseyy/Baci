import { QuizRoomError } from './contracts';
import { sha256Hex } from './crypto';
import { rollbackShardOwner } from './edge-admission-purge';
import {
  readCommittedCustomerAdmissionWithRetry,
  type StoredCustomerSummary,
} from './edge-admission-release';
import { postShardClaim } from './edge-control-state-cache';

function assertFinalizableCustomerRecord(
  existing: StoredCustomerSummary | null,
  params: {
    checkInRequestId: string;
    admissionId?: string;
    deviceHash?: string;
  }
): asserts existing is StoredCustomerSummary & { deviceHash: string } {
  if (!existing?.deviceHash) {
    throw new QuizRoomError(
      'QUIZ_ADMISSION_FINALIZE_FAILED',
      'No reservation',
      503
    );
  }
  const conflict = (msg: string): never => {
    throw new QuizRoomError('QUIZ_ADMISSION_FINALIZE_FAILED', msg, 409);
  };
  if (existing.releasing) conflict('Reservation is being released');
  if (
    existing.provisional &&
    existing.checkInRequestId !== params.checkInRequestId
  ) {
    conflict('Provisional reservation superseded');
  }
  if (!existing.provisional) {
    if (params.deviceHash && existing.deviceHash !== params.deviceHash) {
      conflict('Committed admission bound to another device');
    }
    if (
      !params.deviceHash &&
      existing.checkInRequestId !== params.checkInRequestId &&
      (!params.admissionId || existing.admissionId !== params.admissionId)
    ) {
      conflict('Committed admission mismatch');
    }
  }
}

/**
 * Verifies the customer reservation generation FIRST, promotes and verifies
 * dependent device/email owner shards, then finalizes the customer shard so a
 * stale finalizer never promotes a newer reservation's dependent claims.
 */
export async function finalizeOriginAdmissionInShards(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  eventId: string;
  customerId: string;
  checkInRequestId: string;
  admissionId?: string;
  deviceHash?: string;
  retentionExpiresAtMs: number;
}): Promise<{ finalized: boolean }> {
  const custHash = await sha256Hex(`${params.eventId}:${params.customerId}`);
  const custShard = `edge-adm-cust:${params.eventId}:${custHash.slice(0, 2)}`;
  const custKey = `cust:${params.eventId}:${params.customerId}`;

  const existing = await readCommittedCustomerAdmissionWithRetry(
    params.getCoordinatorStub,
    custShard,
    custKey
  ).catch(() => {
    throw new QuizRoomError(
      'QUIZ_ADMISSION_FINALIZE_FAILED',
      'Failed to read customer admission shard before finalization',
      503
    );
  });
  assertFinalizableCustomerRecord(existing, params);

  const staleEmails = new Set(existing.staleEmailHashes ?? []);
  const activeEmails = Array.from(
    new Set([
      ...(existing.normalizedEmailHash ? [existing.normalizedEmailHash] : []),
      ...(existing.normalizedEmailHashes ?? []),
    ])
  ).filter((h) => h && !staleEmails.has(h));

  const promotionTargets = [
    {
      shardName: `edge-adm-dev:${params.eventId}:${existing.deviceHash.slice(0, 2)}`,
      key: `dev:${params.eventId}:${existing.deviceHash}`,
      conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
      conflictMessage: 'Device already registered',
    },
    ...activeEmails.map((emailHash) => ({
      shardName: `edge-adm-email:${params.eventId}:${emailHash.slice(0, 2)}`,
      key: `email:${params.eventId}:${emailHash}`,
      conflictCode: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
      conflictMessage: 'Email already registered',
    })),
  ];

  const finalizeAttemptId = crypto.randomUUID();
  let finalizeGeneration: number | undefined;
  if (existing.provisional) {
    const leaseRes = await params
      .getCoordinatorStub(custShard)
      .fetch('https://coord.internal/internal/edge-claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'finalize_admission',
          key: custKey,
          deletionFenceKey: `deleted_cust:${params.eventId}:${params.customerId}`,
          checkInRequestId: params.checkInRequestId,
          finalizeAttemptId,
          claimFinalizerLeaseMs: 15_000,
          nowMs: Date.now(),
          retentionExpiresAtMs: params.retentionExpiresAtMs,
        }),
      });
    if (!leaseRes.ok) {
      throw new QuizRoomError(
        'QUIZ_ADMISSION_FINALIZE_FAILED',
        `Failed to acquire finalizer lease (${leaseRes.status})`,
        leaseRes.status === 403 ||
          leaseRes.status === 404 ||
          leaseRes.status === 409
          ? leaseRes.status
          : 503
      );
    }
    const leaseBody = (await leaseRes.json().catch(() => null)) as {
      finalizingGeneration?: number;
    } | null;
    if (typeof leaseBody?.finalizingGeneration === 'number') {
      finalizeGeneration = leaseBody.finalizingGeneration;
    }
  }
  const settledPromotes = await Promise.allSettled(
    promotionTargets.map((target) =>
      postShardClaim(params.getCoordinatorStub, target.shardName, {
        kind: 'unique_owner',
        key: target.key,
        ownerId: params.customerId,
        conflictCode: target.conflictCode,
        conflictMessage: target.conflictMessage,
        retentionExpiresAtMs: params.retentionExpiresAtMs,
        ...(existing.provisional
          ? {
              requireProvisionalRequestId: params.checkInRequestId,
              finalizeAttemptId,
              finalizeGeneration,
            }
          : {}),
      })
    )
  );

  const sealPromotedTargets = () =>
    Promise.all(
      promotionTargets.map((target) =>
        postShardClaim(params.getCoordinatorStub, target.shardName, {
          kind: 'unique_owner',
          key: target.key,
          ownerId: params.customerId,
          conflictCode: target.conflictCode,
          conflictMessage: target.conflictMessage,
          retentionExpiresAtMs: params.retentionExpiresAtMs,
          requireProvisionalRequestId: params.checkInRequestId,
          sealPermanent: true,
        })
      )
    );

  const restorePromotedSiblings = async () => {
    let stillProvisional = false;
    try {
      const latest = await readCommittedCustomerAdmissionWithRetry(
        params.getCoordinatorStub,
        custShard,
        custKey
      );
      if (latest && latest.provisional === false) {
        await sealPromotedTargets().catch(() => undefined);
        return;
      }
      stillProvisional =
        latest === null ||
        (latest.provisional === true &&
          latest.checkInRequestId === params.checkInRequestId);
    } catch {
      stillProvisional = false;
    }
    if (!stillProvisional) return;
    await Promise.allSettled(
      settledPromotes.map((res, idx) => {
        const restoreProvisional =
          res.status === 'fulfilled'
            ? res.value.previousProvisional
            : { ownerId: params.customerId };
        if (!restoreProvisional) return Promise.resolve();
        const target = promotionTargets[idx];
        if (!target) return Promise.resolve();
        return postShardClaim(params.getCoordinatorStub, target.shardName, {
          kind: 'unique_owner',
          key: target.key,
          ownerId: params.customerId,
          conflictCode: target.conflictCode,
          conflictMessage: target.conflictMessage,
          retentionExpiresAtMs: params.retentionExpiresAtMs,
          expectedFinalizeAttemptId: finalizeAttemptId,
          expectedFinalizeGeneration: finalizeGeneration,
          restoreProvisional,
        });
      })
    );
  };

  const failedIdx = settledPromotes.findIndex((r) => r.status === 'rejected');
  if (failedIdx !== -1) {
    await restorePromotedSiblings();
    throw new QuizRoomError(
      'QUIZ_ADMISSION_FINALIZE_FAILED',
      'Failed to verify/extend dependent shard ownership before finalization',
      503
    );
  }

  const res = await params
    .getCoordinatorStub(custShard)
    .fetch('https://coord.internal/internal/edge-claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'finalize_admission',
        key: custKey,
        deletionFenceKey: `deleted_cust:${params.eventId}:${params.customerId}`,
        checkInRequestId: params.checkInRequestId,
        finalizeAttemptId,
        promotedEmailHashes: activeEmails,
        ...(params.admissionId ? { admissionId: params.admissionId } : {}),
        deviceHash: params.deviceHash ?? existing.deviceHash,
        retentionExpiresAtMs: params.retentionExpiresAtMs,
      }),
    });
  if (!res.ok) {
    if (res.status === 409) {
      // Customer shard rejected due to in-progress release or superseding
      // reservation: downgrade our own promoted claims back to provisional
      // using finalizeAttemptId fencing so concurrent finalizers are preserved.
      await restorePromotedSiblings();
    } else if (res.status === 403 || res.status === 404) {
      const rollbackResults = await Promise.allSettled(
        promotionTargets.map((target) =>
          rollbackShardOwner(
            params.getCoordinatorStub,
            target.shardName,
            target.key,
            params.customerId
          )
        )
      );
      if (rollbackResults.some((r) => r.status === 'rejected')) {
        throw new QuizRoomError(
          'QUIZ_ADMISSION_FINALIZE_FAILED',
          'Failed to roll back promoted claims after deletion fence',
          503
        );
      }
    }
    throw new QuizRoomError(
      'QUIZ_ADMISSION_FINALIZE_FAILED',
      `Failed to finalize customer admission shard (${res.status})`,
      res.status === 403 || res.status === 409 ? res.status : 503
    );
  }
  const body = (await res.json().catch(() => null)) as {
    ok?: unknown;
    deviceHash?: unknown;
    normalizedEmailHashes?: unknown;
  } | null;
  if (
    body?.ok !== true ||
    typeof body.deviceHash !== 'string' ||
    !Array.isArray(body.normalizedEmailHashes)
  ) {
    throw new QuizRoomError(
      'QUIZ_ADMISSION_FINALIZE_FAILED',
      'Customer admission shard returned an invalid finalization response',
      503
    );
  }
  // Customer shard is now permanently committed: seal all promoted owner shards
  // to irreversible bare strings so no late finalizer can ever downgrade them.
  if (existing.provisional) {
    await sealPromotedTargets();
  }
  return { finalized: true };
}
