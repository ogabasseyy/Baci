import { QuizRoomError } from './contracts';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { sha256Hex } from './crypto';

export const EDGE_CLAIM_RETENTION_KEY = 'edge_claim_retention_at';
export const DEFAULT_EDGE_CLAIM_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const PURGE_CONCURRENCY = 20;

export async function ensureShardAlarmAt(
  storage: CoordinatorEdgeStorageLike,
  expiresAtMs: number
): Promise<void> {
  const currentAlarm = await storage.getAlarm();
  if (currentAlarm === null || expiresAtMs > currentAlarm) {
    await storage.setAlarm(expiresAtMs);
  }
}

export async function scheduleShardRetentionAlarm(
  storage: CoordinatorEdgeStorageLike,
  expiresAtMs: number
): Promise<void> {
  const existing = await storage.get<number>(EDGE_CLAIM_RETENTION_KEY);
  const nextExpiry = Math.max(existing ?? 0, expiresAtMs);
  if (existing === undefined || nextExpiry > existing) {
    await storage.put(EDGE_CLAIM_RETENTION_KEY, nextExpiry);
  }
  await ensureShardAlarmAt(storage, nextExpiry);
}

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

export async function rollbackShardOwner(
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  shardName: string,
  key: string,
  expectedOwnerId: string
): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await getCoordinatorStub(shardName).fetch(
        'https://coord.internal/internal/edge-claim-purge',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key, expectedOwnerId }),
        }
      );
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as {
          deleted?: unknown;
        } | null;
        if (
          body &&
          typeof body === 'object' &&
          typeof body.deleted === 'boolean'
        ) {
          return;
        }
      }
    } catch {
      // Retry transient shard failure.
    }
  }
  throw new QuizRoomError(
    'QUIZ_ADMISSION_ROLLBACK_FAILED',
    'Failed to roll back partial admission reservation',
    503
  );
}

export async function purgeAtomicKeyInShard(
  storage: CoordinatorEdgeStorageLike,
  key: string,
  expectedOwnerId?: string,
  readOnly?: boolean,
  installDeletionFenceKey?: string,
  fenceNowMs?: number,
  requireProvisionalRequestId?: string
): Promise<{ deleted: boolean; previous?: unknown }> {
  let nextFenceRetention: number | null = null;
  const run = async (
    txn: Pick<CoordinatorEdgeStorageLike, 'get' | 'put' | 'delete'>
  ) => {
    if (installDeletionFenceKey) {
      const now = fenceNowMs ?? Date.now();
      const existingFence = await txn.get<number>(installDeletionFenceKey);
      if (existingFence === undefined) {
        await txn.put(installDeletionFenceKey, now);
      }
      const existingRet = await txn.get<number>(EDGE_CLAIM_RETENTION_KEY);
      const targetRet = Math.max(
        existingRet ?? 0,
        now + DEFAULT_EDGE_CLAIM_RETENTION_MS
      );
      if (existingRet === undefined || targetRet > existingRet) {
        await txn.put(EDGE_CLAIM_RETENTION_KEY, targetRet);
      }
      nextFenceRetention = targetRet;
    }
    const previous = await txn.get<unknown>(key);
    if (previous === undefined) return { deleted: false };
    if (readOnly) return { deleted: false, previous };
    if (requireProvisionalRequestId !== undefined) {
      const rec = previous as {
        provisional?: boolean;
        releasing?: boolean;
        checkInRequestId?: string;
      };
      if (rec?.checkInRequestId !== requireProvisionalRequestId) {
        return { deleted: false };
      }
      // Two-phase release: mark `releasing: true` first, then delete on `finalize_release`.
      if (expectedOwnerId === 'finalize_release') {
        if (rec.releasing !== true) return { deleted: false };
        await txn.delete(key);
        return { deleted: true, previous };
      }
      if (rec.provisional !== true && rec.releasing !== true)
        return { deleted: false };
      if (!rec.releasing) await txn.put(key, { ...rec, releasing: true });
      return { deleted: true, previous };
    }
    if (expectedOwnerId !== undefined) {
      const owner =
        typeof previous === 'string'
          ? previous
          : (previous as { ownerId?: string } | null)?.ownerId;
      if (owner !== expectedOwnerId) {
        return { deleted: false, previous };
      }
    }
    await txn.delete(key);
    return { deleted: true, previous };
  };
  const result =
    typeof storage.transaction === 'function'
      ? await storage.transaction(run)
      : await run(storage);
  if (nextFenceRetention !== null) {
    await ensureShardAlarmAt(storage, nextFenceRetention);
  }
  return result;
}

async function purgeSingleDeletedCustomer(
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  eventId: string,
  customerId: string,
  nowMs: number
): Promise<void> {
  const custHash = await sha256Hex(`${eventId}:${customerId}`);
  const custShard = `edge-adm-cust:${eventId}:${custHash.slice(0, 2)}`;
  const custKey = `cust:${eventId}:${customerId}`;
  const fenceKey = `deleted_cust:${eventId}:${customerId}`;

  // Single atomic DO call installs durable deletion fence AND reads customer metadata.
  const readRes = await getCoordinatorStub(custShard).fetch(
    'https://coord.internal/internal/edge-claim-purge',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: custKey,
        readOnly: true,
        installDeletionFenceKey: fenceKey,
        fenceNowMs: nowMs,
      }),
    }
  );
  if (!readRes.ok) {
    throw new QuizRoomError(
      'QUIZ_PRIVACY_PURGE_FAILED',
      `Failed to fence/read customer admission shard (${readRes.status})`,
      503
    );
  }
  const readBody = (await readRes.json().catch(() => null)) as {
    previous?: {
      deviceHash?: string;
      staleDeviceHashes?: string[];
      normalizedEmailHash?: string;
      normalizedEmailHashes?: string[];
    };
  } | null;
  const prev = readBody?.previous;
  if (!prev) return;

  const deviceHashes = new Set<string>(prev.staleDeviceHashes ?? []);
  if (prev.deviceHash) deviceHashes.add(prev.deviceHash);
  const emailHashes = new Set<string>(prev.normalizedEmailHashes ?? []);
  if (prev.normalizedEmailHash) emailHashes.add(prev.normalizedEmailHash);

  const followups: Promise<Response>[] = [];
  for (const deviceHash of deviceHashes) {
    if (!deviceHash) continue;
    followups.push(
      getCoordinatorStub(
        `edge-adm-dev:${eventId}:${deviceHash.slice(0, 2)}`
      ).fetch('https://coord.internal/internal/edge-claim-purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: `dev:${eventId}:${deviceHash}`,
          expectedOwnerId: customerId,
        }),
      })
    );
  }
  for (const emailHash of emailHashes) {
    if (!emailHash) continue;
    followups.push(
      getCoordinatorStub(
        `edge-adm-email:${eventId}:${emailHash.slice(0, 2)}`
      ).fetch('https://coord.internal/internal/edge-claim-purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: `email:${eventId}:${emailHash}`,
          expectedOwnerId: customerId,
        }),
      })
    );
  }
  if (followups.length > 0) {
    const results = await Promise.all(followups);
    const failed = results.find((r) => !r.ok);
    if (failed) {
      throw new QuizRoomError(
        'QUIZ_PRIVACY_PURGE_FAILED',
        `Failed to purge dependent admission shard (${failed.status})`,
        503
      );
    }
  }

  const delRes = await getCoordinatorStub(custShard).fetch(
    'https://coord.internal/internal/edge-claim-purge',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: custKey }),
    }
  );
  if (!delRes.ok) {
    throw new QuizRoomError(
      'QUIZ_PRIVACY_PURGE_FAILED',
      `Failed to delete customer admission shard (${delRes.status})`,
      503
    );
  }
}

/**
 * Installs durable deletion fences and purges dependent device/email shards in
 * bounded parallel batches so 500-customer privacy pages complete well within
 * the upstream caller deadline.
 */
export async function purgeDeletedCustomersFromAdmissionShards(params: {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  eventId: string;
  deletedCustomerIds: readonly string[];
  onEventCacheInvalidate?: (eventId: string) => void;
}): Promise<void> {
  params.onEventCacheInvalidate?.(params.eventId);
  const nowMs = Date.now();
  for (
    let i = 0;
    i < params.deletedCustomerIds.length;
    i += PURGE_CONCURRENCY
  ) {
    const chunk = params.deletedCustomerIds.slice(i, i + PURGE_CONCURRENCY);
    await Promise.all(
      chunk.map((customerId) =>
        purgeSingleDeletedCustomer(
          params.getCoordinatorStub,
          params.eventId,
          customerId,
          nowMs
        )
      )
    );
  }
}
