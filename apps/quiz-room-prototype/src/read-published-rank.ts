import {
  type QuizControlStateSnapshot,
  type QuizLeaderboardApiEntry,
  type QuizLeaderboardApiResponse,
  QuizRoomError,
} from './contracts';
import type { QuizControlStateStore } from './control-state';
import { sha256Hex } from './crypto';
import type { LiveRankOrderingKey } from './live-rank';
import { binarySearchEntries, findRangeIndexForKey } from './live-rank-order';
import {
  findPublishedRankRange,
  type RangeDirectoryEntry,
} from './published-rank-directory';
import {
  locatorGroup,
  type PublishedRankEntry,
  type PublishedRankProjection,
  type RankLocatorGroup,
  type RankProjectionNamespace,
  rankManifestLane,
  rankModerationKey,
  rankProjectionStub,
} from './published-rank-projection';
import {
  type CachedRead,
  type FanoutEntry,
  resolveLiveReadAccess,
  unavailableLiveLeaderboard,
} from './read-fanout';

function projectionUnavailable(): never {
  throw new QuizRoomError(
    'QUIZ_RANK_PROJECTION_PENDING',
    'Published standings are temporarily unavailable',
    503
  );
}

async function readReplica<T>(
  namespace: RankProjectionNamespace,
  eventId: string,
  key: string,
  version?: number,
  lane?: number
): Promise<T> {
  const endpoint = version === undefined ? 'latest' : 'part';
  const url = new URL(`https://projection.internal/internal/${endpoint}`);
  url.searchParams.set('eventId', eventId);
  if (version !== undefined) {
    url.searchParams.set('key', key);
    url.searchParams.set('version', String(version));
  }
  const response = await rankProjectionStub(
    namespace,
    eventId,
    key,
    lane
  ).fetch(url.href);
  if (response.status === 400)
    throw new Error('Published rank replica rejected its internal query');
  if (!response.ok) projectionUnavailable();
  return response.json() as Promise<T>;
}

async function renderEntry(
  eventId: string,
  row: PublishedRankEntry,
  rank: number,
  state: QuizControlStateStore
): Promise<FanoutEntry['entry']> {
  return {
    displayName: await state.resolveDisplayName(
      eventId,
      row.attemptId,
      row.customerId,
      row.leaderboardUsername
    ),
    rank,
    score: row.score,
    status: row.attemptStatus,
    submittedAt: new Date(row.submittedAtMs).toISOString(),
    totalTimeSeconds: row.elapsedMs / 1000,
  };
}

function resolveRange(
  manifest: PublishedRankProjection,
  locator: LiveRankOrderingKey,
  readPage: (key: string, version: number) => Promise<RangeDirectoryEntry[]>
) {
  if (manifest.rangeDirectory)
    return findPublishedRankRange(manifest.rangeDirectory, locator, readPage);

  const ranges = manifest.ranges ?? [];
  const range = ranges[findRangeIndexForKey(ranges, locator)];
  if (!range) return null;
  return {
    key: `range:${range.rangeId}`,
    version: range.version,
    prefixBeforeCount: range.prefixBeforeCount,
  };
}

export async function readPublishedRank(options: {
  eventId: string;
  merchantId: string;
  customerId: string;
  userId: string;
  control: QuizControlStateSnapshot;
  cached: CachedRead;
  namespace: RankProjectionNamespace;
}): Promise<QuizLeaderboardApiResponse> {
  const { eventId, merchantId, customerId, control, cached, namespace } =
    options;
  const state = resolveLiveReadAccess(options);
  if (!state) return unavailableLiveLeaderboard;

  // A rank-affecting control change must bypass the cached old manifest.
  // Validate at fill time so a lane that has not applied it cannot poison the
  // cache for readers arriving once publication catches up.
  const moderationKey = await rankModerationKey(eventId, control);
  const manifest = await cached<PublishedRankProjection>(
    JSON.stringify(['rank-projection-manifest', eventId, moderationKey]),
    async () => {
      const projection = await readReplica<PublishedRankProjection>(
        namespace,
        eventId,
        'manifest',
        undefined,
        rankManifestLane(customerId)
      );
      if (projection.moderationKey !== moderationKey) projectionUnavailable();
      return projection;
    }
  );
  if (manifest.merchantId === 'unknown' || manifest.merchantId !== merchantId)
    throw new QuizRoomError('QZ031', 'not_authorized', 403);

  const top = await cached<FanoutEntry[]>(
    JSON.stringify([
      'rank-projection-standings',
      eventId,
      manifest.generation,
      control.version,
      control.privacyRevision,
      control.updatedAtMs,
    ]),
    () =>
      Promise.all(
        manifest.top100.map(async ({ entry, rank }) => ({
          match: await sha256Hex(JSON.stringify([eventId, entry.customerId])),
          entry: await renderEntry(eventId, entry, rank, state),
        }))
      )
  );
  const match = await sha256Hex(JSON.stringify([eventId, customerId]));
  const entries = top.map((row) => ({
    ...row.entry,
    isCurrentCustomer: row.match === match,
  }));
  let currentPlayer: QuizLeaderboardApiEntry | null = null;
  const group = locatorGroup(customerId);
  const locatorVersion = manifest.locatorVersions[group];
  if (
    manifest.participantCount > entries.length &&
    !entries.some((row) => row.isCurrentCustomer) &&
    Object.hasOwn(manifest.locatorVersions, group) &&
    locatorVersion !== undefined
  ) {
    const readPart = <T>(key: string, version: number) =>
      cached<T>(
        JSON.stringify(['rank-projection-part', eventId, key, version]),
        () => readReplica(namespace, eventId, key, version)
      );
    const locators = await readPart<RankLocatorGroup>(
      `locator:${group}`,
      locatorVersion
    );
    if (Object.hasOwn(locators, customerId)) {
      const locator = locators[customerId];
      if (!locator) projectionUnavailable();
      const range = await resolveRange(manifest, locator, (key, version) =>
        readPart<RangeDirectoryEntry[]>(key, version)
      );
      if (!range) projectionUnavailable();
      const rows = await readPart<PublishedRankEntry[]>(
        range.key,
        range.version
      );
      const position = binarySearchEntries(rows, locator);
      const own = rows[position.index];
      if (!position.found || own?.customerId !== customerId)
        projectionUnavailable();
      if (own.merchantId !== merchantId)
        throw new QuizRoomError('QZ031', 'not_authorized', 403);
      currentPlayer = {
        ...(await renderEntry(
          eventId,
          own,
          range.prefixBeforeCount + position.index + 1,
          state
        )),
        isCurrentCustomer: true,
      };
    }
  }
  return {
    status: 'live',
    entries,
    currentPlayer,
    participantCount: manifest.participantCount,
  };
}
