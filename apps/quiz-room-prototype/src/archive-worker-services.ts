import {
  type MaterializeShardsDeps,
  type MaterializeShardsPayload,
  orchestrateMaterializeShards,
} from './materialize-shards-orchestrator';
import { readArchiveObject } from './read-archive-object';
import type { PublishedShardEventMetadata } from './result-shard';
import { requireConfiguredSecret } from './ticket';

interface Bindings {
  QUIZ_ARCHIVE_R2?: R2Bucket;
  QUIZ_ARCHIVE_SIGNING_SECRET?: string;
  QUIZ_BATCH_WORKER_JWT?: string;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
}

export function archiveWorkerServices(
  env: Bindings,
  shardCount: number,
  getShard: (name: string) => {
    fetch(input: string, init: RequestInit): Promise<Response>;
  }
) {
  const {
    QUIZ_ARCHIVE_R2: bucket,
    QUIZ_ARCHIVE_SIGNING_SECRET: secret,
    QUIZ_BATCH_WORKER_JWT: jwt,
    SUPABASE_URL: url,
  } = env;
  if (!bucket || !secret || !jwt || !url?.startsWith('https://'))
    throw new Error('Archive settlement bindings unavailable');
  const apiKey = requireConfiguredSecret(
    env.SUPABASE_ANON_KEY,
    'SUPABASE_ANON_KEY'
  );
  const write: MaterializeShardsDeps['materializeShard'] = async (
    name,
    eventMeta,
    records,
    publishMetadata
  ) => {
    const res = await getShard(name).fetch(
      'https://shard.internal/internal/materialize',
      {
        method: 'POST',
        body: JSON.stringify({ eventMeta, records, publishMetadata }),
      }
    );
    if (!res.ok) throw new Error('Failed to write result shard');
  };
  return {
    secret,
    shards: shardCount,
    read: (key: string) => readArchiveObject(bucket, key),
    async rpc(name: string, body: Record<string, unknown>) {
      const res = await fetch(new URL(`/rest/v1/rpc/${name}`, url), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwt}`,
          apikey: apiKey,
        },
        body: JSON.stringify(body),
      });
      if (!res.ok)
        throw new Error(`Settlement RPC failed: ${name} ${res.status}`);
      return res.json();
    },
    async materialize(payload: MaterializeShardsPayload) {
      await orchestrateMaterializeShards(payload, {
        shardCount,
        materializeShard: write,
      });
    },
    async metadata(shard: number, meta: PublishedShardEventMetadata) {
      await write(`${meta.eventId}:shard:${shard}`, meta, [], true);
    },
    async markMaterialized(eventId: string, participantCount: number) {
      const response = await getShard(`${eventId}:shard:0`).fetch(
        'https://shard.internal/internal/mark-materialized',
        {
          method: 'POST',
          body: JSON.stringify({
            eventId,
            nextOffset: participantCount,
            completed: true,
          }),
        }
      );
      if (!response.ok)
        throw new Error('Failed to mark archive results materialized');
    },
  };
}
