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
    vi.clearAllMocks();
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

  it('claims up to 50 targets, bounds product concurrency, and persists finishes per chunk', async () => {
    const batch = [
      makeBroadClaim('storefront_slug', 'ogabassey', 1),
      makeBroadClaim('storefront_hostname', 'ogabassey.com', 2),
      makeBroadClaim('storefront_hostname', 'www.ogabassey.com', 3),
      ...Array.from({ length: 47 }, (_, index) => makeProductClaim(index + 4)),
    ];
    claimCacheInvalidations.mockResolvedValueOnce(batch);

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
      claimed: 50,
      completed: 50,
      failed: 0,
      deadLettersPresent: false,
    });
    expect(claimCacheInvalidations).toHaveBeenCalledTimes(1);
    expect(claimCacheInvalidations).toHaveBeenCalledWith(
      50,
      expect.stringMatching(/^next-cron-/)
    );
    // All 3 broad targets run concurrently so SingleFlight coalesces them,
    // while product drains stay bounded to 10 in flight at a time and each
    // chunk persists immediately (1 broad chunk of 3 + 5 product chunks).
    expect(peakBroadConcurrency).toBe(3);
    expect(peakProductConcurrency).toBeGreaterThan(1);
    expect(peakProductConcurrency).toBeLessThanOrEqual(10);
    expect(finishCacheInvalidations.mock.calls.map(([c]) => c.length)).toEqual([
      3, 10, 10, 10, 10, 7,
    ]);
    expect(finishCacheInvalidation).not.toHaveBeenCalled();
  });

  it('bounds multi-merchant broad concurrency to 5 while keeping same-merchant siblings together', async () => {
    const claims = [];
    let index = 1;
    for (let m = 1; m <= 12; m++) {
      const merchantId = `22222222-2222-4222-8222-${m.toString().padStart(12, '0')}`;
      const slug = `shop-${m}`;
      const host = `shop-${m}.example.com`;
      claims.push(
        makeBroadClaim('storefront_slug', slug, index++, merchantId, [
          slug,
          host,
        ]),
        makeBroadClaim('storefront_hostname', host, index++, merchantId, [
          slug,
          host,
        ])
      );
    }
    claimCacheInvalidations.mockResolvedValueOnce(claims).mockResolvedValue([]);

    let activeBroad = 0;
    let peakBroadConcurrency = 0;
    mocks.drain.mockImplementation(async () => {
      activeBroad += 1;
      peakBroadConcurrency = Math.max(peakBroadConcurrency, activeBroad);
      await Promise.resolve();
      activeBroad -= 1;
      return { ok: true };
    });

    const response = await GET(
      new Request(
        'https://app.usebaci.com/api/cron/drain-cache-invalidations',
        { headers: { Authorization: 'Bearer cron-secret' } }
      )
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      claimed: 24,
      completed: 24,
      failed: 0,
      deadLettersPresent: false,
    });
    expect(peakBroadConcurrency).toBeLessThanOrEqual(5);
    // Pairs of 2 siblings pack into chunks of 4 (never splitting a merchant's pair).
    for (const [chunk] of finishCacheInvalidations.mock.calls) {
      expect(chunk.length).toBeLessThanOrEqual(5);
      const countsByMerchant = new Map<string, number>();
      for (const item of chunk as Array<{ merchantId: string }>) {
        countsByMerchant.set(
          item.merchantId,
          (countsByMerchant.get(item.merchantId) ?? 0) + 1
        );
      }
      for (const count of countsByMerchant.values()) {
        expect(count).toBe(2);
      }
    }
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
