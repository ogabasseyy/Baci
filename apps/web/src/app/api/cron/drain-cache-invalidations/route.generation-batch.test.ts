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

const shared = {
  attempts: 1,
  generation: 9,
  merchant_id: '22222222-2222-4222-8222-222222222222',
  product_slugs: ['cache-phone'],
  related_identifiers: [
    'shop-one',
    'shop-two',
    'shop-three',
    'shop-four',
    'shop.example.com',
  ],
};

function claim(targetId: string, tokenSuffix: string) {
  return {
    ...shared,
    claim_token: `11111111-1111-4111-8111-${tokenSuffix}`,
    target_id: targetId,
    target_kind: 'storefront_slug' as const,
  };
}

describe('bugfix: shared-generation drain repeats provider work across batches', () => {
  const claimCacheInvalidations = vi.fn();
  const finishCacheInvalidation = vi.fn();
  const hasCacheInvalidationDeadLetters = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CRON_SECRET', 'cron-secret');
    mocks.createCacheInvalidationWriter.mockReturnValue({
      claimCacheInvalidations,
      finishCacheInvalidation,
      hasCacheInvalidationDeadLetters,
    });
    mocks.drain.mockResolvedValue({ ok: true });
    let claimCalls = 0;
    claimCacheInvalidations.mockImplementation(() => {
      claimCalls += 1;
      if (claimCalls === 1) {
        return Promise.resolve([
          claim('shop-one', '000000000001'),
          claim('shop-two', '000000000002'),
        ]);
      }
      if (claimCalls === 2) {
        return Promise.resolve([
          claim('shop-three', '000000000003'),
          claim('shop-four', '000000000004'),
        ]);
      }
      return Promise.resolve([]);
    });
    finishCacheInvalidation.mockResolvedValue(true);
    hasCacheInvalidationDeadLetters.mockResolvedValue(false);
  });

  it('shares a failed concurrent purge but retries a later batch', async () => {
    mocks.drain.mockResolvedValueOnce({
      ok: false,
      errorCode: 'vercel_timeout',
    });
    const response = await GET(
      new Request('https://usebaci.com/api/cron/drain-cache-invalidations', {
        headers: { Authorization: 'Bearer cron-secret' },
      })
    );
    expect(await response.json()).toMatchObject({
      claimed: 4,
      completed: 2,
      failed: 2,
    });
    expect(mocks.drain).toHaveBeenCalledTimes(2);
    expect(
      finishCacheInvalidation.mock.calls.map(([row]) => row.succeeded)
    ).toEqual([false, false, true, true]);
  });

  it('drains one shared generation once then finishes later sibling claims without re-purging', async () => {
    const response = await GET(
      new Request(
        'https://app.usebaci.com/api/cron/drain-cache-invalidations',
        { headers: { Authorization: 'Bearer cron-secret' } }
      )
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      claimed: 4,
      completed: 4,
      failed: 0,
      deadLettersPresent: false,
    });
    // Concurrent and later siblings share one purge, but each keeps its own token.
    expect(mocks.drain).toHaveBeenCalledTimes(1);
    expect(finishCacheInvalidation).toHaveBeenCalledTimes(4);
    expect(
      finishCacheInvalidation.mock.calls.every(
        ([args]) => args?.succeeded === true
      )
    ).toBe(true);
  });
});
