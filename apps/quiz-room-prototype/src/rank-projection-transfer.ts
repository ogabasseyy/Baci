import {
  RANK_COMPONENT_LANES,
  RANK_MANIFEST_LANES,
  type RankProjectionNamespace,
  rankProjectionLaneStub,
  rankProjectionStub,
} from './published-rank-projection';

export const MAX_PARTS_PER_ALARM = 32;
const WRITE_CONCURRENCY = 8;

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
  cursor: number
): Promise<number | null> {
  const total = RANK_MANIFEST_LANES + RANK_COMPONENT_LANES;
  const end = Math.min(total, cursor + MAX_PARTS_PER_ALARM);
  let expired = false;
  await inRankWriteBatches(
    Array.from({ length: end - cursor }, (_, index) => cursor + index),
    async (lanes) => {
      await Promise.all(
        lanes.map(async (lane) => {
          const manifest = lane < RANK_MANIFEST_LANES;
          const stub = rankProjectionLaneStub(
            replicas,
            manifest ? 'rank-manifest' : 'rank-part',
            eventId,
            manifest ? lane : lane - RANK_MANIFEST_LANES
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
    }
  );
  return expired ? EXPIRED_RANK_LANE : end === total ? null : end;
}
