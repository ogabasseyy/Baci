import {
  isEventsSnapshotFresh,
  type QuizEventsSnapshot,
} from './events-edge-cache';

export interface QuizEventsKvNamespace {
  get(key: string, type: 'json'): Promise<unknown>;
  put(key: string, value: string): Promise<void>;
}

export interface QuizEventsKvEnv {
  QUIZ_EDGE_CONFIG_KV?: QuizEventsKvNamespace;
  QUIZ_EVENTS_KV_MIRROR_ENABLED?: string;
  QUIZ_EVENTS_KV_READ_ENABLED?: string;
}

export function getEventsKvConfig(env: QuizEventsKvEnv) {
  const mirrorEnabled = env.QUIZ_EVENTS_KV_MIRROR_ENABLED === 'true';
  const mirrorKv = mirrorEnabled ? env.QUIZ_EDGE_CONFIG_KV : undefined;
  const readKv =
    env.QUIZ_EVENTS_KV_READ_ENABLED === 'true' ? mirrorKv : undefined;
  return { mirrorEnabled, mirrorKv, readKv };
}

export function getSnapshotRevision(
  snapshot: Pick<QuizEventsSnapshot, 'sourceUpdatedAtMs' | 'updatedAtMs'>
): number {
  return snapshot.sourceUpdatedAtMs ?? snapshot.updatedAtMs;
}

export function eventsSnapshotIdKey(merchantId: string): string {
  return `events-snapshot:id:${merchantId}`;
}

export function eventsSnapshotSlugKey(merchantSlug: string): string {
  return `events-snapshot:slug:${merchantSlug}`;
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
