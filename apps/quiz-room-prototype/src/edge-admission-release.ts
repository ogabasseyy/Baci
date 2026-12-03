import { QuizRoomError } from './contracts';
import { sha256Hex } from './crypto';
import { rollbackShardOwner } from './edge-admission-purge';
import { postShardClaim } from './edge-control-state-cache';

export interface StoredCustomerSummary {
  admissionId?: string;
  userId?: string;
  deviceHash?: string;
  normalizedEmailHash?: string;
  normalizedEmailHashes?: string[];
  staleEmailHashes?: string[];
  checkInRequestId?: string;
  provisional?: boolean;
  provisionalExpiresAtMs?: number;
  releasing?: boolean;
}

export async function readCommittedCustomerAdmissionWithRetry(
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  custShard: string,
  custKey: string
): Promise<StoredCustomerSummary | null> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await getCoordinatorStub(custShard).fetch(
        'https://coord.internal/internal/edge-claim-purge',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: custKey, readOnly: true }),
        }
      );
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as {
          deleted?: unknown;
          previous?: StoredCustomerSummary;
        } | null;
        if (
          body &&
          typeof body === 'object' &&
          typeof body.deleted === 'boolean'
        ) {
          return body.previous ?? null;
        }
      }
    } catch {
      // Retry transient shard read failure before failing rollback.
    }
  }
  throw new QuizRoomError(
    'QUIZ_ADMISSION_ROLLBACK_FAILED',
    'Failed to verify customer shard before rolling back partial admission',
    503
  );
}

/**
 * Atomically releases a PROVISIONAL origin-reserved admission on edge when the
 * subsequent origin PostgreSQL RPC rolls back. The check-and-delete of the customer
 * shard runs in a single DO transaction so concurrent finalization can never be undone.
 */
export async function releaseOriginAdmissionFromShards(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  eventId: string;
  customerId: string;
  checkInRequestId: string;
}): Promise<{ released: boolean }> {
  const custHash = await sha256Hex(`${params.eventId}:${params.customerId}`);
  const custShard = `edge-adm-cust:${params.eventId}:${custHash.slice(0, 2)}`;
  const custKey = `cust:${params.eventId}:${params.customerId}`;
  const delRes = await params
    .getCoordinatorStub(custShard)
    .fetch('https://coord.internal/internal/edge-claim-purge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: custKey,
        requireProvisionalRequestId: params.checkInRequestId,
      }),
    });
  if (!delRes.ok) {
    throw new QuizRoomError(
      'QUIZ_ADMISSION_ROLLBACK_FAILED',
      `Failed to release customer admission shard (${delRes.status})`,
      503
    );
  }
  const delBody = (await delRes.json().catch(() => null)) as {
    deleted?: unknown;
    previous?: StoredCustomerSummary;
  } | null;
  if (typeof delBody?.deleted !== 'boolean') {
    throw new QuizRoomError(
      'QUIZ_ADMISSION_ROLLBACK_FAILED',
      'Customer release endpoint returned an invalid response',
      503
    );
  }
  if (!delBody.deleted || !delBody.previous) {
    return { released: false };
  }
  const prev = delBody.previous;
  const emailHashes = new Set<string>();
  if (prev.normalizedEmailHash) emailHashes.add(prev.normalizedEmailHash);
  for (const h of prev.normalizedEmailHashes ?? []) {
    if (h) emailHashes.add(h);
  }
  const cleanups: Promise<void>[] = [];
  if (prev.deviceHash) {
    cleanups.push(
      rollbackShardOwner(
        params.getCoordinatorStub,
        `edge-adm-dev:${params.eventId}:${prev.deviceHash.slice(0, 2)}`,
        `dev:${params.eventId}:${prev.deviceHash}`,
        params.customerId,
        params.checkInRequestId
      )
    );
  }
  for (const emailHash of emailHashes) {
    cleanups.push(
      rollbackShardOwner(
        params.getCoordinatorStub,
        `edge-adm-email:${params.eventId}:${emailHash.slice(0, 2)}`,
        `email:${params.eventId}:${emailHash}`,
        params.customerId,
        params.checkInRequestId
      )
    );
  }
  if (cleanups.length > 0) await Promise.all(cleanups);

  // Step 3: Only delete customer metadata AFTER all dependent dev/email shards are released.
  const finishRes = await params
    .getCoordinatorStub(custShard)
    .fetch('https://coord.internal/internal/edge-claim-purge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: custKey,
        expectedOwnerId: 'finalize_release',
        requireProvisionalRequestId: params.checkInRequestId,
      }),
    });
  if (!finishRes.ok) {
    throw new QuizRoomError(
      'QUIZ_ADMISSION_ROLLBACK_FAILED',
      `Failed to finalize customer release (${finishRes.status})`,
      503
    );
  }
  const finishBody = (await finishRes.json().catch(() => null)) as {
    deleted?: unknown;
  } | null;
  if (typeof finishBody?.deleted !== 'boolean') {
    throw new QuizRoomError(
      'QUIZ_ADMISSION_ROLLBACK_FAILED',
      'Customer release endpoint returned an invalid response',
      503
    );
  }
  return { released: true };
}

export { finalizeOriginAdmissionInShards } from './edge-admission-finalize';
export { cleanupReplacedProvisionalClaims } from './edge-control-state-cache';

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
  retentionExpiresAtMs: number;
}): Promise<{ updated: boolean }> {
  const eventId = params.eventId.toLowerCase();
  const custHash = await sha256Hex(`${eventId}:${params.customerId}`);
  const custShard = `edge-adm-cust:${eventId}:${custHash.slice(0, 2)}`;
  const custKey = `cust:${eventId}:${params.customerId}`;
  const existing = await readCommittedCustomerAdmissionWithRetry(
    params.getCoordinatorStub,
    custShard,
    custKey
  );
  if (!existing?.deviceHash) return { updated: false };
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
      if (released.released) return { updated: false };
    }
    throw new QuizRoomError(
      'QUIZ_ADMISSION_CONFLICT',
      'Cannot update email while a quiz check-in is in progress',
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
  return { updated: true };
}
