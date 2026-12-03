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

describe('bugfix: same-generation product claims must not skip exact purges', () => {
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
          {
            attempts: 1,
            claim_token: '11111111-1111-4111-8111-000000000001',
            generation: 1,
            merchant_id: '22222222-2222-4222-8222-222222222222',
            product_slugs: [],
            related_identifiers: [],
            target_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            target_kind: 'storefront_product' as const,
          },
        ]);
      }
      if (claimCalls === 2) {
        return Promise.resolve([
          {
            attempts: 1,
            claim_token: '11111111-1111-4111-8111-000000000002',
            generation: 1,
            merchant_id: '22222222-2222-4222-8222-222222222222',
            product_slugs: [],
            related_identifiers: [],
            target_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            target_kind: 'storefront_product' as const,
          },
        ]);
      }
      return Promise.resolve([]);
    });
    finishCacheInvalidation.mockResolvedValue(true);
    hasCacheInvalidationDeadLetters.mockResolvedValue(false);
  });

  it('drains each product target even when generation matches across batches', async () => {
    const response = await GET(
      new Request(
        'https://app.usebaci.com/api/cron/drain-cache-invalidations',
        { headers: { Authorization: 'Bearer cron-secret' } }
      )
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      claimed: 2,
      completed: 2,
      failed: 0,
      deadLettersPresent: false,
    });
    expect(mocks.drain).toHaveBeenCalledTimes(2);
  });
});
