import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createCacheInvalidationWriter: vi.fn(),
  drain: vi.fn(),
}));

vi.mock('@/lib/drain-storefront-cache-invalidation', () => ({
  drainStorefrontCacheInvalidation: mocks.drain,
}));
vi.mock('@/lib/cache-invalidation-writer', () => ({
  createCacheInvalidationWriter: mocks.createCacheInvalidationWriter,
}));

import { GET } from './route';

const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';

function makeBroadClaim(
  targetKind: 'storefront_slug' | 'storefront_hostname',
  targetId: string,
  index: number,
  merchantId = MERCHANT_ID,
  relatedIdentifiers = ['ogabassey', 'ogabassey.com', 'www.ogabassey.com']
) {
  return {
    attempts: 1,
    claim_token: `11111111-1111-4111-8111-${index.toString().padStart(12, '0')}`,
    generation: 42,
    merchant_id: merchantId,
    product_slugs: [],
    related_identifiers: relatedIdentifiers,
    target_id: targetId,
    target_kind: targetKind,
  };
}

function makeProductClaim(index: number) {
  return {
    attempts: 1,
    claim_token: `11111111-1111-4111-8111-${index.toString().padStart(12, '0')}`,
    generation: 1,
    merchant_id: MERCHANT_ID,
    product_slugs: [`product-${index}`],
    related_identifiers: [],
    target_id: `product-${index}`,
    target_kind: 'storefront_product' as const,
  };
}

describe('bugfix: bulk storefront_product backlog must not starve behind broad targets', () => {
  const claimCacheInvalidations = vi.fn();
  const finishCacheInvalidation = vi.fn();
  const finishCacheInvalidations = vi.fn();
  const hasCacheInvalidationDeadLetters = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('CRON_SECRET', 'cron-secret');
    mocks.createCacheInvalidationWriter.mockReturnValue({
      claimCacheInvalidations,
      finishCacheInvalidation,
      finishCacheInvalidations,
      hasCacheInvalidationDeadLetters,
    });
    finishCacheInvalidation.mockResolvedValue(true);
    finishCacheInvalidations.mockImplementation((inputs: unknown[]) =>
      Promise.resolve(inputs.map(() => true))
    );
    hasCacheInvalidationDeadLetters.mockResolvedValue(false);
  });

  it('claims batches of 20 up to 60 total, bounds product concurrency, and persists finishes per chunk', async () => {
    let nextProduct = 1;
    // Model finish_cache_invalidation: exact finishes increment the broad
    // generation, but cannot release a still-claimed broad row.
    let broadClaimed = false;
    let generation = 42;
    const finishedBroadGenerations: number[] = [];
    claimCacheInvalidations.mockImplementation(async (size: number) => {
      const rows = broadClaimed
        ? []
        : [
            makeBroadClaim('storefront_slug', 'ogabassey', 1),
            makeBroadClaim('storefront_hostname', 'ogabassey.com', 2),
            makeBroadClaim('storefront_hostname', 'www.ogabassey.com', 3),
          ].map((row) => ({ ...row, generation }));
      broadClaimed = true;
      return [
        ...rows,
        ...Array.from({ length: size - rows.length }, () =>
          makeProductClaim(nextProduct++)
        ),
      ];
    });
    finishCacheInvalidations.mockImplementation(
      async (inputs: { targetKind: string; generation: number }[]) =>
        inputs.map((input) => {
          if (input.targetKind === 'storefront_product') generation++;
          else {
            finishedBroadGenerations.push(input.generation);
            broadClaimed = false;
          }
          return true;
        })
    );

    let activeProducts = 0;
    let peakProductConcurrency = 0;
    let activeBroad = 0;
    let peakBroadConcurrency = 0;

    mocks.drain.mockImplementation(
      async (claim: { target_kind: string; target_id: string }) => {
        if (claim.target_kind === 'storefront_product') {
          activeProducts += 1;
          peakProductConcurrency = Math.max(
            peakProductConcurrency,
            activeProducts
          );
          await Promise.resolve();
          activeProducts -= 1;
        } else {
          activeBroad += 1;
          peakBroadConcurrency = Math.max(peakBroadConcurrency, activeBroad);
          await Promise.resolve();
          activeBroad -= 1;
        }
        return { ok: true };
      }
    );

    const response = await GET(
      new Request(
        'https://app.usebaci.com/api/cron/drain-cache-invalidations',
        { headers: { Authorization: 'Bearer cron-secret' } }
      )
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      claimed: 60,
      completed: 60,
      failed: 0,
      deadLettersPresent: false,
    });
    expect(claimCacheInvalidations).toHaveBeenCalledTimes(3);
    expect(claimCacheInvalidations).toHaveBeenNthCalledWith(
      1,
      20,
      expect.stringMatching(/^next-cron-/)
    );
    expect(peakBroadConcurrency).toBe(1);
    // One broad purge and 57 distinct products. Only the original generation
    // is acknowledged, leaving the newer follow-up due for the next tick.
    expect(mocks.drain).toHaveBeenCalledTimes(58);
    expect(mocks.drain.mock.calls[0]?.[0].target_kind).toBe('storefront_slug');
    expect(finishedBroadGenerations).toEqual([42, 42, 42]);
    expect(generation).toBe(99);
    expect(peakProductConcurrency).toBeGreaterThan(1);
    expect(peakProductConcurrency).toBeLessThanOrEqual(10);
    // Product progress is durable per chunk before the broad lease releases.
    expect(finishCacheInvalidations.mock.calls.map(([c]) => c.length)).toEqual([
      10, 7, 10, 10, 10, 10, 3,
    ]);
    expect(finishCacheInvalidation).not.toHaveBeenCalled();
  });

  it('releases the original broad token even when a product chunk fails to persist', async () => {
    const broad = makeBroadClaim('storefront_slug', 'ogabassey', 42);
    claimCacheInvalidations.mockResolvedValueOnce([
      broad,
      ...Array.from({ length: 19 }, (_, i) => makeProductClaim(i + 1)),
    ]);
    mocks.drain.mockResolvedValue({ ok: true });
    finishCacheInvalidations.mockRejectedValueOnce(new Error('writer lost'));

    const response = await GET(
      new Request(
        'https://app.usebaci.com/api/cron/drain-cache-invalidations',
        { headers: { Authorization: 'Bearer cron-secret' } }
      )
    );
    expect(response.status).toBe(500);
    expect(finishCacheInvalidations).toHaveBeenCalledTimes(2);
    expect(finishCacheInvalidations).toHaveBeenLastCalledWith([
      expect.objectContaining({
        generation: 42,
        claimToken: broad.claim_token,
        succeeded: true,
      }),
    ]);
  });

  it('stops claiming additional broad-only batches once the execution time cutoff is reached', async () => {
    const now = vi
      .spyOn(Date, 'now')
      .mockReturnValueOnce(1_000)
      .mockReturnValueOnce(1_000)
      .mockReturnValueOnce(15_000)
      .mockReturnValue(31_500);
    let nextIndex = 1;
    claimCacheInvalidations.mockImplementation(() =>
      Promise.resolve(
        Array.from({ length: 5 }, (_, slot) => {
          const id = nextIndex++;
          const merchantId = `22222222-2222-4222-8222-${id.toString().padStart(12, '0')}`;
          return makeBroadClaim(
            'storefront_slug',
            `shop-${slot}-${id}`,
            id,
            merchantId,
            [`shop-${slot}-${id}`]
          );
        })
      )
    );
    mocks.drain.mockResolvedValue({ ok: true });

    const response = await GET(
      new Request(
        'https://app.usebaci.com/api/cron/drain-cache-invalidations',
        { headers: { Authorization: 'Bearer cron-secret' } }
      )
    );
    now.mockRestore();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      claimed: 10,
      completed: 10,
      failed: 0,
      deadLettersPresent: false,
    });
    expect(claimCacheInvalidations).toHaveBeenCalledTimes(2);
    expect(finishCacheInvalidations.mock.calls.map(([c]) => c.length)).toEqual([
      5, 5,
    ]);
  });

  it('rejects a malformed claim batch exceeding 5 broad targets', async () => {
    claimCacheInvalidations.mockResolvedValueOnce(
      Array.from({ length: 6 }, (_, index) =>
        makeBroadClaim('storefront_slug', `shop-${index}`, index + 1)
      )
    );

    const response = await GET(
      new Request(
        'https://app.usebaci.com/api/cron/drain-cache-invalidations',
        { headers: { Authorization: 'Bearer cron-secret' } }
      )
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Invalid claim payload' });
    expect(mocks.drain).not.toHaveBeenCalled();
  });

  it('persists earlier chunks before a later chunk fails so completed progress is not lost', async () => {
    const batch = Array.from({ length: 20 }, (_, index) =>
      makeProductClaim(index + 1)
    );
    claimCacheInvalidations.mockResolvedValueOnce(batch);
    mocks.drain.mockResolvedValue({ ok: true });
    finishCacheInvalidations
      .mockResolvedValueOnce(Array.from({ length: 10 }, () => true))
      .mockRejectedValueOnce(new Error('writer lost on chunk 2'));

    const response = await GET(
      new Request(
        'https://app.usebaci.com/api/cron/drain-cache-invalidations',
        { headers: { Authorization: 'Bearer cron-secret' } }
      )
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Failed to persist invalidation outcome',
    });
    expect(finishCacheInvalidations).toHaveBeenCalledTimes(2);
    expect(finishCacheInvalidations.mock.calls[0]?.[0]).toHaveLength(10);
    expect(finishCacheInvalidations.mock.calls[1]?.[0]).toHaveLength(10);
  });

  it('returns 500 when batched finish persistence reports a false result', async () => {
    claimCacheInvalidations.mockResolvedValueOnce([
      makeProductClaim(1),
      makeProductClaim(2),
    ]);
    mocks.drain.mockResolvedValue({ ok: true });
    finishCacheInvalidations.mockResolvedValueOnce([true, false]);

    const falseRes = await GET(
      new Request(
        'https://app.usebaci.com/api/cron/drain-cache-invalidations',
        { headers: { Authorization: 'Bearer cron-secret' } }
      )
    );
    expect(falseRes.status).toBe(500);
    expect(await falseRes.json()).toEqual({
      error: 'Failed to persist invalidation outcome',
    });
  });
});
