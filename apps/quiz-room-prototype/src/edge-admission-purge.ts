import { QuizRoomError } from './contracts';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';

export const EDGE_CLAIM_RETENTION_KEY = 'edge_claim_retention_at';
export const DEFAULT_EDGE_CLAIM_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SHARD_ALARM_MS = 8_640_000_000_000_000;

export { purgeDeletedCustomersFromAdmissionShards } from './edge-admission-privacy-purge';

export async function ensureShardAlarmAt(
  storage: CoordinatorEdgeStorageLike,
  expiresAtMs: number
): Promise<void> {
  if (!Number.isFinite(expiresAtMs) || expiresAtMs >= MAX_SHARD_ALARM_MS) {
    return;
  }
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
  expectedOwnerId: string,
  requireProvisionalRequestId?: string
): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await getCoordinatorStub(shardName).fetch(
        'https://coord.internal/internal/edge-claim-purge',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            key,
            expectedOwnerId,
            ...(requireProvisionalRequestId
              ? { requireProvisionalRequestId }
              : {}),
          }),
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

export interface EdgeClaimPurgeBody {
  key: string;
  expectedOwnerId?: string;
  readOnly?: boolean;
  installDeletionFenceKey?: string;
  fenceNowMs?: number;
  requireProvisionalRequestId?: string;
  rootCheckInRequestId?: string;
}

export async function purgeAtomicKeyInShard(
  storage: CoordinatorEdgeStorageLike,
  key: string,
  expectedOwnerId?: string,
  readOnly?: boolean,
  installDeletionFenceKey?: string,
  fenceNowMs?: number,
  requireProvisionalRequestId?: string,
  rootCheckInRequestId?: string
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
    if (
      !readOnly &&
      requireProvisionalRequestId !== undefined &&
      expectedOwnerId === undefined &&
      key.startsWith('cust:')
    ) {
      // Persist cancellation tombstone so a delayed pre-reservation for this
      // abandoned checkInRequestId cannot recreate a 7d lock after release, and
      // advance the root request generation once so retries derive a stable ID.
      const cancelKey = `cancelled_chk_req:${requireProvisionalRequestId}`;
      const alreadyCancelled = (await txn.get<number>(cancelKey)) !== undefined;
      await txn.put(cancelKey, 1);
      if (!alreadyCancelled) {
        const rootKey = `chk_req_gen:${rootCheckInRequestId ?? requireProvisionalRequestId}`;
        const prevGen = (await txn.get<number>(rootKey)) ?? 0;
        await txn.put(rootKey, prevGen + 1);
      }
    }
    if (previous === undefined) return { deleted: false };
    if (readOnly) return { deleted: false, previous };
    if (
      requireProvisionalRequestId !== undefined &&
      expectedOwnerId !== undefined &&
      expectedOwnerId !== 'finalize_release'
    ) {
      // Generation-fenced owner rollback: only delete if still a provisional
      // owner object for this exact customer AND reservation generation.
      if (typeof previous !== 'object' || previous === null) {
        return { deleted: false, previous };
      }
      const ownerRec = previous as {
        ownerId?: string;
        checkInRequestId?: string;
        provisionalExpiresAtMs?: number;
      };
      if (
        typeof ownerRec.provisionalExpiresAtMs !== 'number' ||
        ownerRec.ownerId !== expectedOwnerId ||
        ownerRec.checkInRequestId !== requireProvisionalRequestId
      ) {
        return { deleted: false, previous };
      }
      await txn.delete(key);
      return { deleted: true, previous };
    }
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
