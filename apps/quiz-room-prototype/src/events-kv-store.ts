import {
  isEventsSnapshotFresh,
  parseEventsSnapshotPayload,
  type QuizEventsSnapshot,
} from './events-edge-cache';

export interface QuizEventsKvNamespace {
  get(key: string, type: 'text'): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl: number }
  ): Promise<void>;
}

export interface QuizEventsKvEnv {
  QUIZ_EDGE_CONFIG_KV?: QuizEventsKvNamespace;
  QUIZ_EVENTS_KV_MIRROR_ENABLED?: string;
  /** Requires both the namespace binding and an active mirror. Otherwise reads stay on the coordinator. */
  QUIZ_EVENTS_KV_READ_ENABLED?: string;
}

const WARNING_INTERVAL_MS = 5 * 60_000;
let nextWarningAtMs = 0;
let suppressedWarnings = 0;

export function getEventsKvConfig(env: QuizEventsKvEnv) {
  const mirrorEnabled =
    !!env.QUIZ_EDGE_CONFIG_KV && env.QUIZ_EVENTS_KV_MIRROR_ENABLED === 'true';
  const mirrorKv = mirrorEnabled ? env.QUIZ_EDGE_CONFIG_KV : undefined;
  const readKv =
    env.QUIZ_EVENTS_KV_READ_ENABLED === 'true' ? mirrorKv : undefined;
  if (env.QUIZ_EVENTS_KV_READ_ENABLED === 'true' && !readKv) {
    const now = Date.now();
    if (now >= nextWarningAtMs) {
      console.warn(
        'Quiz schedule KV reads require a namespace binding and enabled mirroring; using coordinator reads.',
        { scope: 'isolate', suppressedWarnings }
      );
      nextWarningAtMs = now + WARNING_INTERVAL_MS;
      suppressedWarnings = 0;
    } else {
      suppressedWarnings++;
    }
  }
  return { mirrorEnabled, mirrorKv, readKv };
}

export function getSnapshotRevision(
  snapshot: Pick<QuizEventsSnapshot, 'sourceUpdatedAtMs' | 'updatedAtMs'>
): number {
  return Math.min(
    snapshot.sourceUpdatedAtMs ?? snapshot.updatedAtMs,
    snapshot.updatedAtMs
  );
}

export function eventsSnapshotIdKey(merchantId: string): string {
  return `events-snapshot:id:${merchantId}`;
}

export function eventsSnapshotSlugKey(merchantSlug: string): string {
  return `events-snapshot:slug:${merchantSlug}`;
}

export type KvSnapshotReadResult =
  | { status: 'hit'; snapshot: QuizEventsSnapshot }
  | { status: 'invalid' }
  | { status: 'not_found' }
  | { status: 'stale' }
  | { status: 'unavailable' };

export const eventsKvFailureCodes = {
  stale: 'QUIZ_SNAPSHOT_STALE',
  invalid: 'QUIZ_SNAPSHOT_INVALID',
  not_found: 'QUIZ_SNAPSHOT_NOT_FOUND',
  unavailable: 'QUIZ_SNAPSHOT_UNAVAILABLE',
} as const;

/**
 * Reads a merchant schedule snapshot directly from Cloudflare KV without
 * calling `EventCoordinatorDO`.
 */
export async function readEventsSnapshotFromKv(
  kv: QuizEventsKvNamespace,
  stubKey: string,
  nowMs: number
): Promise<KvSnapshotReadResult> {
  let stored: Awaited<ReturnType<typeof readStoredEventsSnapshot>>;
  try {
    stored = await readStoredEventsSnapshot(kv, stubKey);
  } catch {
    return { status: 'unavailable' };
  }
  if (stored.status !== 'hit') return stored;
  const { snapshot } = stored;
  return isEventsSnapshotFresh(snapshot, nowMs)
    ? { status: 'hit', snapshot }
    : { status: 'stale' };
}

export async function readStoredEventsSnapshot(
  kv: QuizEventsKvNamespace,
  stubKey: string
) {
  const text = await kv.get(stubKey, 'text');
  if (text === null) return { status: 'not_found' } as const;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { status: 'invalid' } as const;
  }
  const snapshot = parseStoredEventsSnapshot(raw, stubKey);
  return snapshot
    ? ({ status: 'hit', snapshot } as const)
    : ({ status: 'invalid' } as const);
}

export function parseStoredEventsSnapshot(
  raw: unknown,
  stubKey: string
): QuizEventsSnapshot | undefined {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('updatedAtMs' in raw) ||
    typeof raw.updatedAtMs !== 'number' ||
    !Number.isFinite(raw.updatedAtMs)
  ) {
    return undefined;
  }
  let snapshot: QuizEventsSnapshot;
  try {
    snapshot = parseEventsSnapshotPayload(raw, raw.updatedAtMs);
  } catch {
    return undefined;
  }
  if (
    stubKey !== eventsSnapshotIdKey(snapshot.merchantId) &&
    (!snapshot.merchantSlug ||
      stubKey !== eventsSnapshotSlugKey(snapshot.merchantSlug))
  ) {
    return undefined;
  }
  return snapshot;
}

export const scheduleRetryHeaders = {
  'Cache-Control': 'no-store',
  'Retry-After': '60',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Retry-After',
};
