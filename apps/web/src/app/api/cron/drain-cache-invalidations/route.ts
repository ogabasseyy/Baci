import { NextResponse } from 'next/server';
import { cacheInvalidationPurgeCausalKey } from '@/lib/cache-invalidation-purge-causal-key';
import {
  createCacheInvalidationWriter,
  type FinishCacheInvalidationInput,
} from '@/lib/cache-invalidation-writer';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { drainStorefrontCacheInvalidation } from '@/lib/drain-storefront-cache-invalidation';
import type { CacheInvalidationClaim } from '@/schemas/cache-invalidation-claim';
import { cacheInvalidationDrainCronResponseSchemas } from '@/schemas/cache-invalidation-drain-cron';

export const maxDuration = 60;
const BATCH_SIZE = 50;
const TARGET_BUDGET = 50;
const BROAD_DRAIN_CONCURRENCY = 5;
const PRODUCT_DRAIN_CONCURRENCY = 10;
const CLAIM_CUTOFF_MS = 30_000;
// Report current dead-letter presence on every request. The VPS scheduler owns
// durable transition detection and repeated-alert suppression.

function chunkBroadClaims(
  claims: readonly CacheInvalidationClaim[]
): CacheInvalidationClaim[][] {
  const groups = new Map<string, CacheInvalidationClaim[]>();
  for (const claim of claims) {
    const key = cacheInvalidationPurgeCausalKey(claim);
    const existing = groups.get(key);
    if (existing) existing.push(claim);
    else groups.set(key, [claim]);
  }
  const chunks: CacheInvalidationClaim[][] = [];
  let current: CacheInvalidationClaim[] = [];
  for (const group of groups.values()) {
    if (group.length > BROAD_DRAIN_CONCURRENCY) {
      if (current.length > 0) {
        chunks.push(current);
        current = [];
      }
      for (
        let offset = 0;
        offset < group.length;
        offset += BROAD_DRAIN_CONCURRENCY
      ) {
        chunks.push(group.slice(offset, offset + BROAD_DRAIN_CONCURRENCY));
      }
      continue;
    }
    if (
      current.length > 0 &&
      current.length + group.length > BROAD_DRAIN_CONCURRENCY
    ) {
      chunks.push(current);
      current = [];
    }
    current.push(...group);
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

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
  let claimed = 0;
  let completed = 0;
  let failed = 0;
  // Within one cron invocation, a successful purge for merchant+generation
  // covers every outbox row that shares that causal identity. Later claim
  // batches must finish siblings without repeating provider work.
  const completedCausalKeys = new Set<string>();
  const drainClaim = async (claim: CacheInvalidationClaim) => {
    const causalKey = cacheInvalidationPurgeCausalKey(claim);
    let result: Awaited<ReturnType<typeof drainStorefrontCacheInvalidation>>;
    if (completedCausalKeys.has(causalKey)) {
      result = { ok: true };
    } else {
      try {
        result = await drainStorefrontCacheInvalidation(claim);
      } catch {
        result = { errorCode: 'drain_unexpected_failure', ok: false };
      }
      if (result.ok) {
        completedCausalKeys.add(causalKey);
      }
    }
    return { claim, result };
  };

  while (claimed < TARGET_BUDGET && Date.now() - startedAt < CLAIM_CUTOFF_MS) {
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

    // Drain broad targets in bounded causal-key chunks (preserving
    // SingleFlight coalescing for same-merchant slug/hostname siblings), then
    // drain exact product targets in bounded chunks. Persist finish outcomes
    // after each chunk so earlier completed work survives a later timeout or
    // persistence error.
    const chunks = [
      ...chunkBroadClaims(broadClaims),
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
      for (const { result } of drainedChunk) {
        if (result.ok) completed += 1;
        else failed += 1;
      }
    }
  }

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
