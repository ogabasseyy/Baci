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
  hasCacheInvalidationDeadLetters(): Promise<boolean>;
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
        return res.rows;
      });
    },

    finishCacheInvalidation(input) {
      return withVerifiedCacheInvalidationClient(config, async (client) => {
        const res = await client.query<{ finish_cache_invalidation: boolean }>(
          `SELECT public.finish_cache_invalidation(
             $1::uuid, $2::text, $3::text, $4::bigint,
             $5::uuid, $6::boolean, $7::text, $8::int
           ) AS finish_cache_invalidation`,
          [
            input.merchantId,
            input.targetKind,
            input.targetId,
            input.generation,
            input.claimToken,
            input.succeeded,
            input.errorCode ?? null,
            input.retryAfterSeconds ?? null,
          ]
        );
        return res.rows[0]?.finish_cache_invalidation === true;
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
