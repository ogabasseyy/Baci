import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { sha256Hex } from './crypto';

const EDGE_CLAIM_RETENTION_KEY = 'edge_claim_retention_at';
export const DEFAULT_EDGE_CLAIM_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export async function scheduleShardRetentionAlarm(
  storage: CoordinatorEdgeStorageLike,
  expiresAtMs: number
): Promise<void> {
  const existing = await storage.get<number>(EDGE_CLAIM_RETENTION_KEY);
  const nextExpiry = Math.max(existing ?? 0, expiresAtMs);
  if (existing === undefined || nextExpiry > existing) {
    await storage.put(EDGE_CLAIM_RETENTION_KEY, nextExpiry);
  }
  const currentAlarm = await storage.getAlarm();
  if (currentAlarm === null || nextExpiry > currentAlarm) {
    await storage.setAlarm(nextExpiry);
  }
}

/**
 * Matches `resolveQuizDevice` in `apps/web/src/lib/quiz/quiz-device-hash.ts`:
 * HMAC-SHA256(pepper, `native:${fingerprint.toLowerCase()}`).
 */
export async function computePepperedDeviceHash(
  fingerprint: string,
  pepper: string
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pepper),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`native:${fingerprint.toLowerCase()}`)
  );
  return Array.from(new Uint8Array(sig), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

export function purgeAtomicKeyInShard(
  storage: CoordinatorEdgeStorageLike,
  key: string,
  expectedOwnerId?: string
): Promise<{ deleted: boolean; previous?: unknown }> {
  const run = async (
    txn: Pick<CoordinatorEdgeStorageLike, 'get' | 'put' | 'delete'>
  ) => {
    const previous = await txn.get<unknown>(key);
    if (previous === undefined) return { deleted: false };
    if (expectedOwnerId !== undefined && previous !== expectedOwnerId) {
      return { deleted: false, previous };
    }
    await txn.delete(key);
    return { deleted: true, previous };
  };
  return typeof storage.transaction === 'function'
    ? storage.transaction(run)
    : run(storage);
}

/**
 * Purges customer, device, and normalized-email admission records from
 * sharded DOs immediately when a customer is privacy-deleted.
 */
export async function purgeDeletedCustomersFromAdmissionShards(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  eventId: string;
  deletedCustomerIds: readonly string[];
  onEventCacheInvalidate?: (eventId: string) => void;
}): Promise<void> {
  params.onEventCacheInvalidate?.(params.eventId);
  for (const customerId of params.deletedCustomerIds) {
    const custHash = await sha256Hex(`${params.eventId}:${customerId}`);
    const res = await params
      .getCoordinatorStub(
        `edge-adm-cust:${params.eventId}:${custHash.slice(0, 2)}`
      )
      .fetch('https://coord.internal/internal/edge-claim-purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: `cust:${params.eventId}:${customerId}` }),
      });
    if (!res.ok) continue;
    const purged = (await res.json().catch(() => null)) as {
      deleted?: boolean;
      previous?: { deviceHash?: string; normalizedEmailHash?: string };
    } | null;
    const prev = purged?.previous;
    const followups: Promise<unknown>[] = [];
    if (prev?.deviceHash) {
      followups.push(
        params
          .getCoordinatorStub(
            `edge-adm-dev:${params.eventId}:${prev.deviceHash.slice(0, 2)}`
          )
          .fetch('https://coord.internal/internal/edge-claim-purge', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              key: `dev:${params.eventId}:${prev.deviceHash}`,
            }),
          })
      );
    }
    if (prev?.normalizedEmailHash) {
      followups.push(
        params
          .getCoordinatorStub(
            `edge-adm-email:${params.eventId}:${prev.normalizedEmailHash.slice(0, 2)}`
          )
          .fetch('https://coord.internal/internal/edge-claim-purge', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              key: `email:${params.eventId}:${prev.normalizedEmailHash}`,
            }),
          })
      );
    }
    if (followups.length > 0) await Promise.all(followups);
  }
}
