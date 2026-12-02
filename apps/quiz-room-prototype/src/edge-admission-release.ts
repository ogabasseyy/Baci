import { QuizRoomError } from './contracts';
import { sha256Hex } from './crypto';
import { rollbackShardOwner } from './edge-admission-purge';
import { postShardClaim } from './edge-control-state-cache';

interface StoredCustomerSummary {
  deviceHash?: string;
  normalizedEmailHash?: string;
  normalizedEmailHashes?: string[];
  staleEmailHashes?: string[];
  checkInRequestId?: string;
  provisional?: boolean;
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
    deleted?: boolean;
    previous?: StoredCustomerSummary;
  } | null;
  if (!delBody?.deleted || !delBody.previous) {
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
        params.customerId
      )
    );
  }
  for (const emailHash of emailHashes) {
    cleanups.push(
      rollbackShardOwner(
        params.getCoordinatorStub,
        `edge-adm-email:${params.eventId}:${emailHash.slice(0, 2)}`,
        `email:${params.eventId}:${emailHash}`,
        params.customerId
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
  return { released: true };
}

export async function cleanupReplacedProvisionalClaims(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  eventId: string;
  customerId: string;
  currentDeviceHash: string;
  currentEmailHash?: string;
  replaced: { deviceHashes: string[]; normalizedEmailHashes: string[] };
}): Promise<void> {
  const cleanups: Promise<void>[] = [];
  for (const oldDevice of params.replaced.deviceHashes) {
    if (oldDevice && oldDevice !== params.currentDeviceHash) {
      cleanups.push(
        rollbackShardOwner(
          params.getCoordinatorStub,
          `edge-adm-dev:${params.eventId}:${oldDevice.slice(0, 2)}`,
          `dev:${params.eventId}:${oldDevice}`,
          params.customerId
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
          params.customerId
        )
      );
    }
  }
  if (cleanups.length > 0) await Promise.all(cleanups);
}

/**
 * Atomically promotes and verifies dependent device/email owner shards FIRST
 * (strictly validating `{ ok: true, created: boolean }` on every shard), then
 * finalizes the customer shard so a customer record is never finalized if a
 * dependent claim was superseded after the 30s provisional TTL.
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
  if (!existing?.deviceHash) {
    throw new QuizRoomError(
      'QUIZ_ADMISSION_FINALIZE_FAILED',
      'No customer admission reservation found to finalize',
      503
    );
  }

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
    throw new QuizRoomError(
      'QUIZ_ADMISSION_FINALIZE_FAILED',
      `Failed to finalize customer admission shard (${res.status})`,
      503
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
