import { logger } from '@/lib/logger';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';

export interface EdgeShardTop100Entry {
  attemptId: string;
  customerId: string;
  userId: string;
  leaderboardUsername: string;
  rank: number;
  score: number;
  status: string;
  submittedAtMs: number | null;
  totalTimeSeconds: number | null;
}

export interface EdgeShardEventMetadata {
  eventId: string;
  merchantId: string;
  mode: 'test' | 'live';
  eventStatus: 'completed' | 'cancelled';
  publishedAtMs: number;
  endsAtMs: number;
  participantCount: number;
  top100: readonly EdgeShardTop100Entry[];
  retentionExpiresAtMs: number;
}

export interface EdgeShardResultRecord {
  eventId: string;
  merchantId: string;
  attemptId: string;
  userId: string;
  customerId: string;
  leaderboardUsername: string;
  rank: number;
  score: number;
  totalQuestions: number;
  attemptStatus: string;
  submittedAtMs: number;
  totalTimeSeconds: number;
  hasAward: boolean;
  retentionExpiresAtMs: number;
}

export interface PublishQuizResultShardsResult {
  published: boolean;
  reason?: string;
  chunksSent: number;
  recordsMaterialized: number;
}

const MAX_CHUNK_SIZE = 500;
const PUBLISH_TIMEOUT_MS = 15_000;

/**
 * Publishes finalized quiz results and published leaderboard metadata to the
 * Cloudflare Worker's ResultShardDO fleet (`/api/quiz/admin/materialize-shards`)
 * in bounded chunks so returning players read results from Cloudflare with zero
 * Supabase queries per non-winner viewer.
 */
export async function publishQuizResultShardsToEdge(
  input: {
    eventMeta: EdgeShardEventMetadata;
    records: readonly EdgeShardResultRecord[];
  },
  options: {
    fetchImpl?: typeof fetch;
    chunkSize?: number;
  } = {}
): Promise<PublishQuizResultShardsResult> {
  const workerUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret = getQuizInternalCoordinatorSecret();
  if (!workerUrl || !coordinatorSecret) {
    return {
      published: false,
      reason: 'edge_worker_not_configured',
      chunksSent: 0,
      recordsMaterialized: 0,
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const chunkSize = Math.max(
    1,
    Math.min(MAX_CHUNK_SIZE, options.chunkSize ?? MAX_CHUNK_SIZE)
  );
  const chunks: EdgeShardResultRecord[][] = [];
  if (input.records.length === 0) {
    chunks.push([]);
  } else {
    for (let i = 0; i < input.records.length; i += chunkSize) {
      chunks.push(input.records.slice(i, i + chunkSize));
    }
  }

  let totalMaterialized = 0;
  for (let idx = 0; idx < chunks.length; idx += 1) {
    const chunk = chunks[idx] ?? [];
    const isLastChunk = idx === chunks.length - 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PUBLISH_TIMEOUT_MS);
    try {
      const response = await fetchImpl(
        `${workerUrl}/api/quiz/admin/materialize-shards`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${coordinatorSecret}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            eventMeta: input.eventMeta,
            records: chunk,
            // Stage rows first and only publish eventMeta / seed empty shards on
            // the final chunk so a mid-publish failure never exposes partial
            // leaderboard coverage to mobile readers.
            initializeEmptyShards: isLastChunk,
            publishMetadata: isLastChunk,
          }),
          signal: controller.signal,
        }
      );
      if (!response.ok) {
        logger.error({
          chunkIndex: idx,
          event: 'quiz_edge_shard_publish_failed',
          eventId: input.eventMeta.eventId,
          message: 'Cloudflare result shard materialization returned non-OK',
          status: response.status,
        });
        return {
          published: false,
          reason: `http_${response.status}`,
          chunksSent: idx,
          recordsMaterialized: totalMaterialized,
        };
      }
      totalMaterialized += chunk.length;
    } catch (error) {
      logger.error({
        chunkIndex: idx,
        error: error instanceof Error ? error.message : 'unknown',
        event: 'quiz_edge_shard_publish_error',
        eventId: input.eventMeta.eventId,
        message: 'Cloudflare result shard materialization request failed',
      });
      return {
        published: false,
        reason: 'network_error',
        chunksSent: idx,
        recordsMaterialized: totalMaterialized,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    published: true,
    chunksSent: chunks.length,
    recordsMaterialized: totalMaterialized,
  };
}
