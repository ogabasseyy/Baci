import {
  isEventsSnapshotFresh,
  type QuizEventsSnapshot,
} from './events-edge-cache';

export interface QuizEventsKvNamespace {
  get(key: string, type: 'json'): Promise<unknown>;
  put(key: string, value: string): Promise<void>;
}

export function getSnapshotRevision(
  snapshot: Pick<QuizEventsSnapshot, 'sourceUpdatedAtMs' | 'updatedAtMs'>
): number {
  return snapshot.sourceUpdatedAtMs ?? snapshot.updatedAtMs;
}

function getSnapshotKeys(snapshot: QuizEventsSnapshot): string[] {
  const keys = [`events-snapshot:id:${snapshot.merchantId}`];
  if (snapshot.merchantSlug) {
    keys.push(`events-snapshot:slug:${snapshot.merchantSlug}`);
  }
  return keys;
}

/**
 * Mirrors an authoritative merchant schedule snapshot into Cloudflare KV across
 * both `merchantId` and optional `merchantSlug` keys while enforcing monotonic
 * revision ordering per key so late out-of-order deliveries can never roll a
 * key backward and retries after a partial write heal missing/older keys.
 */
export async function syncEventsSnapshotToKv(
  kv: QuizEventsKvNamespace,
  snapshot: QuizEventsSnapshot
): Promise<{ keysWritten: string[]; keysSkipped: string[] }> {
  const incomingRev = getSnapshotRevision(snapshot);
  const serialized = JSON.stringify(snapshot);
  const keysWritten: string[] = [];
  const keysSkipped: string[] = [];

  for (const key of getSnapshotKeys(snapshot)) {
    const existing = (await kv.get(key, 'json')) as QuizEventsSnapshot | null;
    const existingRev = existing ? getSnapshotRevision(existing) : undefined;
    if (existingRev !== undefined && incomingRev <= existingRev) {
      keysSkipped.push(key);
      continue;
    }
    await kv.put(key, serialized);
    keysWritten.push(key);
  }

  return { keysWritten, keysSkipped };
}

export type KvSnapshotReadResult =
  | { status: 'hit'; snapshot: QuizEventsSnapshot }
  | { status: 'not_found' }
  | { status: 'stale' };

/**
 * Reads a merchant schedule snapshot directly from Cloudflare KV without
 * calling `EventCoordinatorDO`.
 */
export async function readEventsSnapshotFromKv(
  kv: QuizEventsKvNamespace,
  stubKey: string,
  nowMs: number
): Promise<KvSnapshotReadResult> {
  const raw = (await kv.get(stubKey, 'json')) as QuizEventsSnapshot | null;
  if (!raw || typeof raw !== 'object' || typeof raw.merchantId !== 'string') {
    return { status: 'not_found' };
  }
  if (!isEventsSnapshotFresh(raw, nowMs)) {
    return { status: 'stale' };
  }
  return { status: 'hit', snapshot: raw };
}
