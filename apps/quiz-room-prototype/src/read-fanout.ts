import {
  type QuizControlStateSnapshot,
  type QuizLeaderboardApiEntry,
  type QuizLeaderboardApiResponse,
  QuizRoomError,
} from './contracts';
import {
  DEFAULT_CONTROL_STATE_MAX_AGE_MS,
  QuizControlStateStore,
} from './control-state';
import { sha256Hex } from './crypto';

export type FanoutEntry = {
  match: string;
  entry: Omit<QuizLeaderboardApiEntry, 'isCurrentCustomer'>;
};
export interface SharedStandings {
  merchantId: string;
  version: number;
  participantCount: number;
  top100: FanoutEntry[];
}
export interface PlayerBucket {
  refreshedStandings?: SharedStandings;
  version: number;
  players: FanoutEntry[];
}
export type CachedRead = <T>(
  key: string,
  fill: () => Promise<T>,
  maxAgeSeconds?: number
) => Promise<T>;
export function edgeReadCache(origin: string): CachedRead {
  return async <T>(key: string, fill: () => Promise<T>, maxAgeSeconds = 3) => {
    if (typeof caches === 'undefined' || maxAgeSeconds <= 0) return fill();
    const cache = await caches.open('quiz-private-reads-v1');
    const url = new URL(`/__quiz_read_cache/${await sha256Hex(key)}`, origin)
      .href;
    const hit = await cache.match(url);
    if (hit) return (await hit.json()) as T;
    const value = await fill();
    await cache.put(
      url,
      Response.json(value, {
        headers: { 'cache-control': `max-age=${Math.trunc(maxAgeSeconds)}` },
      })
    );
    return value;
  };
}
export function assertReadSourceFresh(
  control: QuizControlStateSnapshot,
  nowMs: number
) {
  if (!control.sourceControlRequired) return;
  const confirmed = control.sourceConfirmedAtMs;
  if (
    typeof confirmed !== 'number' ||
    !Number.isSafeInteger(confirmed) ||
    confirmed <= 0 ||
    confirmed > nowMs ||
    nowMs - confirmed > DEFAULT_CONTROL_STATE_MAX_AGE_MS
  ) {
    throw new QuizRoomError(
      'QUIZ_CONTROL_STATE_STALE',
      'Quiz control source is stale',
      503
    );
  }
}
export const unavailableLiveLeaderboard = {
  status: 'unavailable',
  entries: [],
  currentPlayer: null,
  participantCount: 0,
} satisfies QuizLeaderboardApiResponse;

export function resolveLiveReadAccess(options: {
  eventId: string;
  customerId: string;
  userId: string;
  control: QuizControlStateSnapshot;
}): QuizControlStateStore | null {
  const { eventId, customerId, userId, control } = options;
  const publication = control.publishedEvents[eventId];
  // The committed archive owns the final, compacted ranks.
  if (
    control.cancelledEvents[eventId] ||
    publication?.eventStatus === 'cancelled' ||
    publication?.publicationVersion
  )
    return null;
  assertReadSourceFresh(control, Date.now());
  const state = new QuizControlStateStore(control);
  if (!state.isFresh(Date.now()))
    throw new QuizRoomError(
      'QUIZ_CONTROL_STATE_STALE',
      'Leaderboard control state is stale',
      503
    );
  if (
    state.isTesterRevoked(eventId, userId) ||
    state.isCustomerDeleted(customerId) ||
    state.isCustomerBlocked(eventId, customerId)
  )
    throw new QuizRoomError('QZ031', 'not_authorized', 403);
  return state;
}

export function assertRankMerchant(
  sourceMerchantId: string,
  merchantId: string
) {
  if (sourceMerchantId === 'unknown')
    throw new QuizRoomError(
      'QUIZ_RANK_PROJECTION_PENDING',
      'Standings are awaiting publication',
      503
    );
  if (sourceMerchantId !== merchantId)
    throw new QuizRoomError('QZ031', 'not_authorized', 403);
}

export async function readLiveFanout(options: {
  eventId: string;
  merchantId: string;
  customerId: string;
  userId: string;
  control: QuizControlStateSnapshot;
  cached: CachedRead;
  loadStandings: () => Promise<SharedStandings>;
  loadPositions: (bucket: string, version: number) => Promise<PlayerBucket>;
}): Promise<QuizLeaderboardApiResponse> {
  const {
    eventId,
    merchantId,
    customerId,
    control,
    cached,
    loadStandings,
    loadPositions,
  } = options;
  if (!resolveLiveReadAccess(options)) return unavailableLiveLeaderboard;
  const key = JSON.stringify([
    eventId,
    control.version,
    control.privacyRevision ?? 0,
    control.updatedAtMs,
    control.sourceConfirmedAtMs,
  ]);
  let board = await cached(`standings:${key}`, loadStandings);
  const match = await sha256Hex(JSON.stringify([eventId, customerId]));
  function personalize(snapshot: SharedStandings) {
    assertRankMerchant(snapshot.merchantId, merchantId);
    return snapshot.top100.map((row) => ({
      ...row.entry,
      isCurrentCustomer: row.match === match,
    }));
  }
  let entries = personalize(board);
  let currentPlayer: QuizLeaderboardApiEntry | null = null;
  if (
    board.participantCount > entries.length &&
    !entries.some((row) => row.isCurrentCustomer)
  ) {
    const suffix = Array.from(customerId).slice(-3).join('');
    const positions = await cached(
      JSON.stringify(['positions', key, board.version, suffix]),
      async () => {
        const result = await loadPositions(suffix, board.version);
        if (
          result.version !== board.version &&
          result.refreshedStandings?.version !== result.version
        )
          throw new QuizRoomError(
            'QUIZ_STANDINGS_CHANGED',
            'Standings changed during read',
            503
          );
        return result;
      }
    );
    if (positions.refreshedStandings) {
      board = positions.refreshedStandings;
      entries = personalize(board);
    }
    const own = positions.players.find((row) => row.match === match);
    if (own) currentPlayer = { ...own.entry, isCurrentCustomer: true };
  }
  return {
    status: 'live',
    entries,
    currentPlayer,
    participantCount: board.participantCount,
  };
}
