import type { QuizControlStateSnapshot } from './contracts';
import { sha256Hex } from './crypto';
import type {
  LiveRankEntry,
  LiveRankOrderingKey,
  LiveRankRangeMeta,
} from './live-rank';

import type { RangeDirectoryEntry } from './published-rank-directory';

export const RANK_MANIFEST_LANES = 16;
export const RANK_COMPONENT_LANES = 128;

export type PublishedRankEntry = Omit<LiveRankEntry, 'userId'>;

export function toPublishedRankEntry({
  userId: _userId,
  ...entry
}: LiveRankEntry): PublishedRankEntry {
  return entry;
}

export interface PublishedRankProjection {
  generation: number;
  rankVersion: number;
  merchantId: string;
  participantCount: number;
  moderationKey: string;
  top100: { rank: number; entry: PublishedRankEntry }[];
  ranges: Omit<LiveRankRangeMeta, 'minKey'>[];
  rangeDirectory?: RangeDirectoryEntry[];
  locatorVersions: Record<string, number>;
  componentLanes?: number[];
}

export type PublishedRankLedger = Pick<
  PublishedRankProjection,
  'generation' | 'rankVersion' | 'moderationKey' | 'componentLanes'
>;

export function toPublishedRankLedger({
  generation,
  rankVersion,
  moderationKey,
  componentLanes,
}: PublishedRankProjection): PublishedRankLedger {
  return { generation, rankVersion, moderationKey, componentLanes };
}

export type RankLocatorGroup = Record<string, LiveRankOrderingKey>;

export interface RankProjectionNamespace {
  idFromName(name: string): DurableObjectId;
  get(
    id: DurableObjectId,
    options: { locationHint: 'weur' }
  ): { fetch(url: string, init?: RequestInit): Promise<Response> };
}

export function locatorGroup(customerId: string) {
  return Array.from(customerId).slice(-2).join('');
}

function laneOf(key: string, laneCount: number) {
  let hash = 2166136261;
  for (const ch of key) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  return (hash >>> 0) % laneCount;
}

export function rankManifestLane(customerId: string) {
  return laneOf(customerId, RANK_MANIFEST_LANES);
}

export function rankComponentLane(key: string) {
  return laneOf(key, RANK_COMPONENT_LANES);
}

export function rankProjectionStub(
  ns: RankProjectionNamespace,
  eventId: string,
  key: string,
  manifestLane = 0
) {
  const role = key === 'manifest' ? 'rank-manifest' : 'rank-part';
  const lane = key === 'manifest' ? manifestLane : rankComponentLane(key);
  return rankProjectionLaneStub(ns, role, eventId, lane);
}

export function rankProjectionLaneStub(
  ns: RankProjectionNamespace,
  role: 'rank-manifest' | 'rank-part',
  eventId: string,
  lane: number
) {
  const id = ns.idFromName(JSON.stringify([role, eventId, lane]));
  return ns.get(id, { locationHint: 'weur' });
}

/** Fields that can alter compact rank order, independent of heartbeat time. */
export function rankModerationKey(
  eventId: string,
  control: QuizControlStateSnapshot
): Promise<string> {
  const eventPrefix = `${eventId}:`;
  return sha256Hex(
    JSON.stringify([
      [...new Set(control.blockedAttemptIds)].sort(),
      [...new Set(control.disqualifiedAttemptIds)].sort(),
      control.blockedCustomerKeys
        .filter((id) => id.startsWith(eventPrefix))
        .sort(),
      control.revokedTesterKeys
        .filter((id) => id.startsWith(eventPrefix))
        .sort(),
    ])
  );
}
