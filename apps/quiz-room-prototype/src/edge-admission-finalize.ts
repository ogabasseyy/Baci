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
      'No customer admission reservation found to finalize',
      503
    );
  }
  const conflict = (msg: string): never => {
    throw new QuizRoomError('QUIZ_ADMISSION_FINALIZE_FAILED', msg, 409);
  };
  if (existing.releasing) {
    conflict('Provisional reservation is currently being released');
  }
  if (
    existing.provisional &&
    existing.checkInRequestId !== params.checkInRequestId
  ) {
    conflict('Provisional reservation was superseded by another request');
  }
  if (!existing.provisional) {
    if (params.deviceHash && existing.deviceHash !== params.deviceHash) {
      conflict('Committed admission is bound to another device');
    }
    if (
      !params.deviceHash &&
      existing.checkInRequestId !== params.checkInRequestId &&
      (!params.admissionId || existing.admissionId !== params.admissionId)
    ) {
      conflict('Committed admission does not match finalization request');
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

  try {
    const promotes: Promise<unknown>[] = [
      postShardClaim(
        params.getCoordinatorStub,
        `edge-adm-dev:${params.eventId}:${existing.deviceHash.slice(0, 2)}`,
        {
          kind: 'unique_owner',
          key: `dev:${params.eventId}:${existing.deviceHash}`,
          ownerId: params.customerId,
          conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
          conflictMessage: 'Device already registered',
          retentionExpiresAtMs: params.retentionExpiresAtMs,
        }
      ),
    ];
    for (const emailHash of activeEmails) {
      promotes.push(
        postShardClaim(
          params.getCoordinatorStub,
          `edge-adm-email:${params.eventId}:${emailHash.slice(0, 2)}`,
          {
            kind: 'unique_owner',
            key: `email:${params.eventId}:${emailHash}`,
            ownerId: params.customerId,
            conflictCode: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
            conflictMessage: 'Email already registered',
            retentionExpiresAtMs: params.retentionExpiresAtMs,
          }
        )
      );
    }
    await Promise.all(promotes);
  } catch {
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
        ...(params.admissionId ? { admissionId: params.admissionId } : {}),
        ...(params.deviceHash ? { deviceHash: params.deviceHash } : {}),
        retentionExpiresAtMs: params.retentionExpiresAtMs,
      }),
    });
  if (!res.ok) {
    // If a privacy purge fenced/deleted the customer after our initial read,
    // immediately roll back any dependent owner claims we just promoted/recreated.
    if (res.status === 403 || res.status === 404) {
      await Promise.allSettled([
        rollbackShardOwner(
          params.getCoordinatorStub,
          `edge-adm-dev:${params.eventId}:${existing.deviceHash.slice(0, 2)}`,
          `dev:${params.eventId}:${existing.deviceHash}`,
          params.customerId
        ),
        ...activeEmails.map((emailHash) =>
          rollbackShardOwner(
            params.getCoordinatorStub,
            `edge-adm-email:${params.eventId}:${emailHash.slice(0, 2)}`,
            `email:${params.eventId}:${emailHash}`,
            params.customerId
          )
        ),
      ]);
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
  return { finalized: true };
}
