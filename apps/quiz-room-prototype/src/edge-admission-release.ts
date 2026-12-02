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
  checkInRequestId?: string;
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
            checkInRequestId?: string;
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
 * Releases a fresh origin-reserved admission on edge when the subsequent origin
 * PostgreSQL RPC fails. Only deletes keys matching `checkInRequestId` and
 * `customerId` so a pre-existing admission is never disturbed.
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
  if (!prev || prev.checkInRequestId !== params.checkInRequestId) {
    return { released: false };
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
  if (prev.normalizedEmailHash) {
    cleanups.push(
      rollbackShardOwner(
        params.getCoordinatorStub,
        `edge-adm-email:${params.eventId}:${prev.normalizedEmailHash.slice(0, 2)}`,
        `email:${params.eventId}:${prev.normalizedEmailHash}`,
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
