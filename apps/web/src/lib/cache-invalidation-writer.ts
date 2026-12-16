import 'server-only';
import {
  CacheInvalidationWriterError,
  withVerifiedCacheInvalidationClient,
} from '@/lib/cache-invalidation-writer-session';
import {
  type CacheInvalidationWriterRuntime,
  readCacheInvalidationWriterRuntime,
} from '@/schemas/cache-invalidation-writer-runtime';

export { CacheInvalidationWriterError };

export interface FinishCacheInvalidationInput {
  claimToken: string;
  errorCode?: string;
  generation: number;
  merchantId: string;
  retryAfterSeconds?: number;
  succeeded: boolean;
  targetId: string;
  targetKind: string;
}

export interface CacheInvalidationWriter {
  claimCacheInvalidations(
    batchSize: number,
    workerId: string
  ): Promise<unknown[]>;
  finishCacheInvalidation(
    input: FinishCacheInvalidationInput
  ): Promise<boolean>;
  finishCacheInvalidations?(
    inputs: readonly FinishCacheInvalidationInput[]
  ): Promise<boolean[]>;
  hasCacheInvalidationDeadLetters(): Promise<boolean>;
}

const FINISH_CACHE_INVALIDATION_SQL = `SELECT public.finish_cache_invalidation(
  $1::uuid, $2::text, $3::text, $4::bigint,
  $5::uuid, $6::boolean, $7::text, $8::int
) AS finish_cache_invalidation`;

function finishCacheInvalidationParams(input: FinishCacheInvalidationInput) {
  return [
    input.merchantId,
    input.targetKind,
    input.targetId,
    input.generation,
    input.claimToken,
    input.succeeded,
    input.errorCode ?? null,
    input.retryAfterSeconds ?? null,
  ];
}

function normalizePgBigIntGeneration(value: unknown): unknown {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) {
    return value;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : value;
}

function normalizeClaimRow(row: unknown): unknown {
  if (typeof row !== 'object' || row === null || !('generation' in row)) {
    return row;
  }
  return {
    ...row,
    generation: normalizePgBigIntGeneration(
      (row as { generation: unknown }).generation
    ),
  };
}

export function createCacheInvalidationWriter(
  runtimeOverride?: CacheInvalidationWriterRuntime | null
): CacheInvalidationWriter | null {
  const config =
    runtimeOverride === undefined
      ? readCacheInvalidationWriterRuntime()
      : runtimeOverride;
  if (!config) return null;

  return {
    claimCacheInvalidations(batchSize, workerId) {
      return withVerifiedCacheInvalidationClient(config, async (client) => {
        const res = await client.query(
          'SELECT * FROM public.claim_cache_invalidations($1::int, $2::text)',
          [batchSize, workerId]
        );
        return res.rows.map(normalizeClaimRow);
      });
    },

    finishCacheInvalidation(input) {
      return withVerifiedCacheInvalidationClient(config, async (client) => {
        const res = await client.query<{ finish_cache_invalidation: boolean }>(
          FINISH_CACHE_INVALIDATION_SQL,
          finishCacheInvalidationParams(input)
        );
        return res.rows[0]?.finish_cache_invalidation === true;
      });
    },

    finishCacheInvalidations(inputs) {
      if (inputs.length === 0) return Promise.resolve([]);
      return withVerifiedCacheInvalidationClient(config, async (client) => {
        const results: boolean[] = [];
        for (const input of inputs) {
          const res = await client.query<{
            finish_cache_invalidation: boolean;
          }>(
            FINISH_CACHE_INVALIDATION_SQL,
            finishCacheInvalidationParams(input)
          );
          results.push(res.rows[0]?.finish_cache_invalidation === true);
        }
        return results;
      });
    },

    hasCacheInvalidationDeadLetters() {
      return withVerifiedCacheInvalidationClient(config, async (client) => {
        const res = await client.query<{
          has_cache_invalidation_dead_letters: boolean;
        }>(
          'SELECT public.has_cache_invalidation_dead_letters() AS has_cache_invalidation_dead_letters'
        );
        return res.rows[0]?.has_cache_invalidation_dead_letters === true;
      });
    },
  };
}
