import { type QuizControlStateSnapshot, QuizRoomError } from './contracts';

const CONTROL_STATE_CACHE_TTL_MS = 5_000;

interface CachedControlState {
  snapshot: QuizControlStateSnapshot;
  fetchedAtMs: number;
}

const controlStateCache = new Map<string, CachedControlState>();

export function resetEdgeControlStateCacheForTests(): void {
  controlStateCache.clear();
}

export function invalidateEdgeControlStateCache(eventId: string): void {
  controlStateCache.delete(eventId);
}

export async function readCachedControlState(
  getCoordinatorStub: (name: string) => { fetch: typeof fetch },
  eventId: string,
  nowMs: number
): Promise<QuizControlStateSnapshot> {
  const cached = controlStateCache.get(eventId);
  if (cached && nowMs - cached.fetchedAtMs < CONTROL_STATE_CACHE_TTL_MS) {
    return cached.snapshot;
  }
  const res = await getCoordinatorStub(eventId)
    .fetch(
      `https://coord.internal/internal/control-state?eventId=${encodeURIComponent(eventId)}`,
      { method: 'GET' }
    )
    .catch(() => null);
  if (!res?.ok) {
    throw new QuizRoomError(
      'QUIZ_CONTROL_STATE_UNAVAILABLE',
      'Authoritative quiz control state is temporarily unavailable',
      503
    );
  }
  const snapshot = (await res.json()) as QuizControlStateSnapshot;
  controlStateCache.set(eventId, { snapshot, fetchedAtMs: nowMs });
  return snapshot;
}
