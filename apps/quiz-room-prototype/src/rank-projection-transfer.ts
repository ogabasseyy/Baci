import {
  RANK_MANIFEST_LANES,
  type RankProjectionNamespace,
  rankProjectionLaneStub,
  rankProjectionStub,
} from './published-rank-projection';

export const MAX_PARTS_PER_ALARM = 32;
const WRITE_CONCURRENCY = 8;
export const RANK_RENEW_MS = 12 * 60 * 60 * 1000;
export const RANK_LANE_EXPIRY_MS = 2 * RANK_RENEW_MS;
const RENEW_GUARD_MS = 5 * 60 * 1000;

export class RankProjectionReplicaError extends Error {
  constructor(
    readonly operation: 'stage-manifest' | 'stage-part' | 'renew',
    readonly status: number
  ) {
    super(
      operation === 'renew'
        ? 'Unable to renew quiz rank projection'
        : 'Unable to stage a quiz rank projection'
    );
  }
}

export async function inRankWriteBatches<T>(
  items: readonly T[],
  write: (chunk: T[]) => Promise<void>
) {
  for (let offset = 0; offset < items.length; offset += WRITE_CONCURRENCY)
    await write(items.slice(offset, offset + WRITE_CONCURRENCY));
}

export async function stageRankReplica(
  replicas: RankProjectionNamespace,
  eventId: string,
  key: string,
  version: number,
  payload: string,
  lane?: number
) {
  const res = await rankProjectionStub(replicas, eventId, key, lane).fetch(
    'https://projection.internal/internal/stage',
    {
      method: 'POST',
      body: JSON.stringify({ eventId, key, version, payload }),
    }
  );
  if (!res.ok)
    throw new RankProjectionReplicaError(
      key === 'manifest' ? 'stage-manifest' : 'stage-part',
      res.status
    );
}

export const EXPIRED_RANK_LANE = -1;

export async function renewRankReplicaLanes(
  replicas: RankProjectionNamespace,
  eventId: string,
  cursor: number,
  componentLanes: readonly number[]
): Promise<number | null> {
  const total = RANK_MANIFEST_LANES + componentLanes.length;
  const end = Math.min(total, cursor + MAX_PARTS_PER_ALARM);
  let expired = false;
  let failure: PromiseRejectedResult | undefined;
  await inRankWriteBatches(
    Array.from({ length: end - cursor }, (_, index) => cursor + index),
    async (lanes) => {
      const outcomes = await Promise.allSettled(
        lanes.map(async (lane) => {
          const component = componentLanes[lane - RANK_MANIFEST_LANES];
          const stub = rankProjectionLaneStub(
            replicas,
            component === undefined ? 'rank-manifest' : 'rank-part',
            eventId,
            component ?? lane
          );
          const res = await stub.fetch(
            'https://projection.internal/internal/renew',
            {
              method: 'POST',
              body: JSON.stringify({ eventId }),
            }
          );
          if (res.status === 409) expired = true;
          else if (!res.ok)
            throw new RankProjectionReplicaError('renew', res.status);
        })
      );
      failure ??= outcomes.find((result) => result.status === 'rejected');
    }
  );
  if (!expired && failure) throw failure.reason;
  return expired ? EXPIRED_RANK_LANE : end === total ? null : end;
}

export async function advanceRankRenewal(
  replicas: RankProjectionNamespace,
  eventId: string,
  cursor: number,
  previousAt: number,
  nowMs: number,
  componentLanes: readonly number[] | undefined
) {
  const next =
    componentLanes === undefined ||
    nowMs - previousAt >= RANK_LANE_EXPIRY_MS - RENEW_GUARD_MS
      ? EXPIRED_RANK_LANE
      : await renewRankReplicaLanes(replicas, eventId, cursor, componentLanes);
  if (next === EXPIRED_RANK_LANE)
    return { cursor: null, renewedAt: nowMs - RANK_LANE_EXPIRY_MS };
  // A successful cycle starts at the earliest possible lane renewal.
  return {
    cursor: next,
    renewedAt: next === null ? previousAt + RANK_RENEW_MS : null,
  };
}
