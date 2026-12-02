import { QuizRoomError } from './contracts';
import { sha256Hex } from './crypto';
import { rollbackShardOwner } from './edge-admission-purge';

export async function readCommittedCustomerAdmissionWithRetry(
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  custShard: string,
  custKey: string
): Promise<{
  deviceHash?: string;
  normalizedEmailHash?: string;
  normalizedEmailHashes?: string[];
  checkInRequestId?: string;
  provisional?: boolean;
} | null> {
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
          previous?: {
            deviceHash?: string;
            normalizedEmailHash?: string;
            normalizedEmailHashes?: string[];
            checkInRequestId?: string;
            provisional?: boolean;
          };
        } | null;
        return body?.previous ?? null;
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
 * Releases a PROVISIONAL origin-reserved admission on edge when the subsequent
 * origin PostgreSQL RPC rolls back. Never deletes a finalized/committed admission.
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
  const prev = await readCommittedCustomerAdmissionWithRetry(
    params.getCoordinatorStub,
    custShard,
    custKey
  );
  if (
    prev?.provisional !== true ||
    prev.checkInRequestId !== params.checkInRequestId
  ) {
    return { released: false };
  }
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
  const delRes = await params
    .getCoordinatorStub(custShard)
    .fetch('https://coord.internal/internal/edge-claim-purge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: custKey }),
    });
  if (!delRes.ok) {
    throw new QuizRoomError(
      'QUIZ_ADMISSION_ROLLBACK_FAILED',
      `Failed to release customer admission shard (${delRes.status})`,
      503
    );
  }
  return { released: true };
}

/**
 * Atomically finalizes a provisional origin reservation after PostgreSQL commits
 * and extends retention on customer, device, and email shards through `endsAt + 7d`.
 */
export async function finalizeOriginAdmissionInShards(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  eventId: string;
  customerId: string;
  checkInRequestId: string;
  admissionId: string;
  retentionExpiresAtMs: number;
}): Promise<{ finalized: boolean }> {
  const custHash = await sha256Hex(`${params.eventId}:${params.customerId}`);
  const custShard = `edge-adm-cust:${params.eventId}:${custHash.slice(0, 2)}`;
  const res = await params
    .getCoordinatorStub(custShard)
    .fetch('https://coord.internal/internal/edge-claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'finalize_admission',
        key: `cust:${params.eventId}:${params.customerId}`,
        checkInRequestId: params.checkInRequestId,
        admissionId: params.admissionId,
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
    deviceHash?: string;
    normalizedEmailHashes?: string[];
  } | null;

  const bumps: Promise<Response>[] = [];
  if (body?.deviceHash) {
    bumps.push(
      params
        .getCoordinatorStub(
          `edge-adm-dev:${params.eventId}:${body.deviceHash.slice(0, 2)}`
        )
        .fetch('https://coord.internal/internal/edge-claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: 'unique_owner',
            key: `dev:${params.eventId}:${body.deviceHash}`,
            ownerId: params.customerId,
            conflictCode: 'QUIZ_DEVICE_LIMIT_REACHED',
            conflictMessage: 'Device already registered',
            retentionExpiresAtMs: params.retentionExpiresAtMs,
          }),
        })
    );
  }
  for (const emailHash of body?.normalizedEmailHashes ?? []) {
    bumps.push(
      params
        .getCoordinatorStub(
          `edge-adm-email:${params.eventId}:${emailHash.slice(0, 2)}`
        )
        .fetch('https://coord.internal/internal/edge-claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: 'unique_owner',
            key: `email:${params.eventId}:${emailHash}`,
            ownerId: params.customerId,
            conflictCode: 'QUIZ_IDENTITY_ATTEMPT_LIMIT',
            conflictMessage: 'Email already registered',
            retentionExpiresAtMs: params.retentionExpiresAtMs,
          }),
        })
    );
  }
  if (bumps.length > 0) {
    const results = await Promise.all(bumps);
    const failed = results.find((r) => !r.ok);
    if (failed) {
      throw new QuizRoomError(
        'QUIZ_ADMISSION_FINALIZE_FAILED',
        `Failed to extend dependent shard retention (${failed.status})`,
        503
      );
    }
  }
  return { finalized: true };
}
