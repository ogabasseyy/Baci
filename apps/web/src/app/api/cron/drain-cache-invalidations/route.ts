import { NextResponse } from 'next/server';
import { cacheInvalidationPurgeCausalKey } from '@/lib/cache-invalidation-purge-causal-key';
import {
  createCacheInvalidationWriter,
  type FinishCacheInvalidationInput,
} from '@/lib/cache-invalidation-writer';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { drainStorefrontCacheInvalidation } from '@/lib/drain-storefront-cache-invalidation';
import { SingleFlight } from '@/lib/single-flight';
import type { CacheInvalidationClaim } from '@/schemas/cache-invalidation-claim';
import { cacheInvalidationDrainCronResponseSchemas } from '@/schemas/cache-invalidation-drain-cron';

export const maxDuration = 60;
const BATCH_SIZE = 20;
const TARGET_BUDGET = 60;
const PRODUCT_DRAIN_CONCURRENCY = 10;
const CLAIM_CUTOFF_MS = 30_000;
// Report current dead-letter presence on every request. The VPS scheduler owns
// durable transition detection and repeated-alert suppression.

function chunkProductClaims(
  claims: readonly CacheInvalidationClaim[]
): CacheInvalidationClaim[][] {
  const chunks: CacheInvalidationClaim[][] = [];
  for (
    let offset = 0;
    offset < claims.length;
    offset += PRODUCT_DRAIN_CONCURRENCY
  ) {
    chunks.push(claims.slice(offset, offset + PRODUCT_DRAIN_CONCURRENCY));
  }
  return chunks;
}

export async function GET(request: Request): Promise<NextResponse> {
  if (!hasValidCronSecret(request.headers, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const writer = createCacheInvalidationWriter();
  if (!writer) {
    return NextResponse.json(
      { error: 'Cache invalidation writer is not configured' },
      { status: 503 }
    );
  }

  const startedAt = Date.now();
  const workerId = `next-cron-${startedAt}`;
  let broadDrains = 0;
  let productDrains = 0;
  let claimed = 0;
  let completed = 0;
  let failed = 0;
  // Within one cron invocation, a successful purge for merchant+generation
  // covers every outbox row that shares that causal identity. Later claim
  // batches must finish siblings without repeating provider work.
  const completedCausalKeys = new Set<string>();
  // Share the entire drain, including synchronous Next tag expiration.
  // Scope to this request so no other worker can acknowledge an older purge.
  const inFlight = new SingleFlight<
    Awaited<ReturnType<typeof drainStorefrontCacheInvalidation>>
  >();
  const drainClaim = async (claim: CacheInvalidationClaim) => {
    const causalKey = cacheInvalidationPurgeCausalKey(claim);
    let result: Awaited<ReturnType<typeof drainStorefrontCacheInvalidation>>;
    if (completedCausalKeys.has(causalKey)) {
      result = { ok: true };
    } else {
      try {
        result = await inFlight.run(causalKey, () => {
          if (claim.target_kind === 'storefront_product') productDrains++;
          else broadDrains++;
          return drainStorefrontCacheInvalidation(claim);
        });
      } catch {
        result = { errorCode: 'drain_unexpected_failure', ok: false };
      }
      if (result.ok) {
        completedCausalKeys.add(causalKey);
      }
    }
    return { claim, result };
  };

  const persist = async (finishInputs: FinishCacheInvalidationInput[]) => {
    let persistedResults: boolean[];
    try {
      persistedResults = writer.finishCacheInvalidations
        ? await writer.finishCacheInvalidations(finishInputs)
        : await Promise.all(
            finishInputs.map((input) => writer.finishCacheInvalidation(input))
          );
    } catch {
      return NextResponse.json(
        { error: 'Failed to persist invalidation outcome' },
        { status: 500 }
      );
    }
    if (
      persistedResults.length !== finishInputs.length ||
      persistedResults.some((persisted) => !persisted)
    ) {
      return NextResponse.json(
        { error: 'Failed to persist invalidation outcome' },
        { status: 500 }
      );
    }
    return null;
  };

  // A full product backlog can re-enqueue all three broad targets after
  // every chunk. Purge immediately, but keep the original successful broad
  // claims leased until this tick ends. PostgreSQL increments their generation
  // on each exact finish and requeues superseded rows when we acknowledge
  // the original generation. Never acknowledge a newer generation here.
  const held: FinishCacheInvalidationInput[] = [];
  const drainBatches = async () => {
    while (
      claimed < TARGET_BUDGET &&
      Date.now() - startedAt < CLAIM_CUTOFF_MS
    ) {
      let rawClaims: unknown[];
      try {
        rawClaims = await writer.claimCacheInvalidations(
          Math.min(BATCH_SIZE, TARGET_BUDGET - claimed),
          workerId
        );
      } catch {
        return NextResponse.json(
          { error: 'Failed to claim invalidations' },
          { status: 500 }
        );
      }
      const parsed =
        cacheInvalidationDrainCronResponseSchemas.claims.safeParse(rawClaims);
      if (!parsed.success) {
        return NextResponse.json(
          { error: 'Invalid claim payload' },
          { status: 500 }
        );
      }
      if (parsed.data.length === 0) break;

      claimed += parsed.data.length;
      const broadClaims = parsed.data.filter(
        (claim) => claim.target_kind !== 'storefront_product'
      );
      const productClaims = parsed.data.filter(
        (claim) => claim.target_kind === 'storefront_product'
      );

      // Broad claims are capped at 5 per batch by the RPC and schema so one
      // concurrent chunk stays bounded while letting SingleFlight coalesce
      // same-merchant siblings. Product claims drain in bounded chunks of 10.
      // Persist outcomes per chunk so completed work survives a later timeout.
      const chunks: CacheInvalidationClaim[][] = [
        ...(broadClaims.length > 0 ? [broadClaims] : []),
        ...chunkProductClaims(productClaims),
      ];

      for (const chunk of chunks) {
        const drainedChunk = await Promise.all(chunk.map(drainClaim));
        const finishInputs: FinishCacheInvalidationInput[] = drainedChunk.map(
          ({ claim, result }) => ({
            claimToken: claim.claim_token,
            generation: claim.generation,
            merchantId: claim.merchant_id,
            succeeded: result.ok,
            targetId: claim.target_id,
            targetKind: claim.target_kind,
            ...(result.ok ? {} : { errorCode: result.errorCode }),
            ...(result.ok || result.retryAfterSeconds === undefined
              ? {}
              : { retryAfterSeconds: result.retryAfterSeconds }),
          })
        );

        const immediate = finishInputs.filter((input) => {
          if (
            input.targetKind !== 'storefront_product' &&
            input.succeeded &&
            parsed.data.length === BATCH_SIZE &&
            claimed < TARGET_BUDGET &&
            productClaims.some(
              (product) => product.merchant_id === input.merchantId
            )
          ) {
            held.push(input);
            return false;
          }
          return true;
        });
        if (immediate.length > 0) {
          const error = await persist(immediate);
          if (error) return error;
        }
        for (const { result } of drainedChunk) {
          if (result.ok) completed += 1;
          else failed += 1;
        }
      }
    }

    return null;
  };

  const batchError = await drainBatches();
  // Release leases even on a later claim, validation or persistence error.
  const releaseError = held.length > 0 ? await persist(held) : null;
  if (batchError) return batchError;
  if (releaseError) return releaseError;

  let deadLetterRaw: unknown;
  try {
    deadLetterRaw = await writer.hasCacheInvalidationDeadLetters();
  } catch {
    return NextResponse.json(
      { error: 'Failed to read invalidation alert state' },
      { status: 500 }
    );
  }
  const deadLetters =
    cacheInvalidationDrainCronResponseSchemas.deadLetters.safeParse(
      deadLetterRaw
    );
  if (!deadLetters.success) {
    return NextResponse.json(
      { error: 'Failed to read invalidation alert state' },
      { status: 500 }
    );
  }
  if (claimed > 0) {
    // Aggregate only. Outbox generations include coalesced updates and
    // completed product rows disappear at the next claim.
    console.info('storefront_cache_drain', {
      broadDrains,
      productDrains,
      claimed,
      completed,
      failed,
    });
  }
  const hasDeadLetters = deadLetters.data;
  return NextResponse.json({
    claimed,
    completed,
    failed,
    ...(hasDeadLetters
      ? { deadLettersPresent: true }
      : { deadLettersPresent: false }),
  });
}
