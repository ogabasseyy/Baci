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

const claim = {
  attempts: 1,
  claim_token: '11111111-1111-4111-8111-111111111111',
  generation: 2,
  merchant_id: '22222222-2222-4222-8222-222222222222',
  product_slugs: ['cache-phone'],
  related_identifiers: ['shop-one', 'shop.example.com'],
  target_id: 'shop-one',
  target_kind: 'storefront_slug',
};

function makeClaim(index: number) {
  return {
    ...claim,
    claim_token: `11111111-1111-4111-8111-${index.toString().padStart(12, '0')}`,
    target_id: `shop-${index}`,
  };
}

function request(secret = 'cron-secret') {
  return new Request(
    'https://app.usebaci.com/api/cron/drain-cache-invalidations',
    {
      headers: { Authorization: `Bearer ${secret}` },
    }
  );
}

describe('GET /api/cron/drain-cache-invalidations', () => {
  const claimCacheInvalidations = vi.fn();
  const finishCacheInvalidation = vi.fn();
  const hasCacheInvalidationDeadLetters = vi.fn();
  let claimCalls = 0;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CRON_SECRET', 'cron-secret');
    mocks.createCacheInvalidationWriter.mockReturnValue({
      claimCacheInvalidations,
      finishCacheInvalidation,
      hasCacheInvalidationDeadLetters,
    });
    claimCalls = 0;
    claimCacheInvalidations.mockImplementation(() => {
      claimCalls += 1;
      return Promise.resolve(claimCalls === 1 ? [claim] : []);
    });
    finishCacheInvalidation.mockResolvedValue(true);
    hasCacheInvalidationDeadLetters.mockResolvedValue(false);
    mocks.drain.mockResolvedValue({ ok: true });
  });

  it('authenticates before claiming, uses optional finish defaults, and completes after ordered delivery', async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      claimed: 1,
      completed: 1,
      failed: 0,
      deadLettersPresent: false,
    });
    expect(claimCacheInvalidations).toHaveBeenNthCalledWith(
      1,
      50,
      expect.stringMatching(/^next-cron-/)
    );
    const finishArgs = finishCacheInvalidation.mock.calls[0]?.[0];
    expect(finishArgs).toMatchObject({ succeeded: true });
    expect(finishArgs).not.toHaveProperty('errorCode');
    expect(finishArgs).not.toHaveProperty('retryAfterSeconds');
    expect(mocks.drain.mock.invocationCallOrder[0]).toBeLessThan(
      finishCacheInvalidation.mock.invocationCallOrder[0]
    );
  });

  it('rejects an invalid secret before constructing restricted writer authority', async () => {
    const response = await GET(request('wrong'));

    expect(response.status).toBe(401);
    expect(mocks.createCacheInvalidationWriter).not.toHaveBeenCalled();
  });

  it('returns 503 when the restricted cache-invalidation writer is not configured', async () => {
    mocks.createCacheInvalidationWriter.mockReturnValueOnce(null);

    const response = await GET(request());

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: 'Cache invalidation writer is not configured',
    });
  });

  it('records a retry when an outer stage is not confirmed', async () => {
    mocks.drain.mockResolvedValue({
      errorCode: 'cloudflare_request_failed',
      ok: false,
      retryAfterSeconds: 120,
    });

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      claimed: 1,
      completed: 0,
      failed: 1,
      deadLettersPresent: false,
    });
    expect(finishCacheInvalidation).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: 'cloudflare_request_failed',
        retryAfterSeconds: 120,
        succeeded: false,
      })
    );
  });

  it('persists an unexpected drainer failure and continues the claimed batch', async () => {
    const firstClaim = makeClaim(1);
    const secondClaim = makeClaim(2);
    const batches = [[firstClaim, secondClaim], []];
    claimCacheInvalidations.mockImplementation(() =>
      Promise.resolve(batches.shift() ?? [])
    );
    mocks.drain
      .mockRejectedValueOnce(new Error('unexpected provider failure'))
      .mockResolvedValueOnce({ ok: true });

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      claimed: 2,
      completed: 1,
      failed: 1,
      deadLettersPresent: false,
    });
    expect(finishCacheInvalidation).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        claimToken: firstClaim.claim_token,
        errorCode: 'drain_unexpected_failure',
        succeeded: false,
      })
    );
    expect(finishCacheInvalidation).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        claimToken: secondClaim.claim_token,
        succeeded: true,
      })
    );
  });

  it('drains successive claim batches before reporting the invocation summary', async () => {
    const batches = [
      Array.from({ length: 2 }, (_, index) => makeClaim(index + 1)),
      [makeClaim(3)],
      [],
    ];
    claimCacheInvalidations.mockImplementation(() =>
      Promise.resolve(batches.shift() ?? [])
    );

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      claimed: 3,
      completed: 3,
      failed: 0,
      deadLettersPresent: false,
    });
    expect(claimCacheInvalidations).toHaveBeenCalledTimes(3);
  });

  it('stops at the fixed target budget even while full batches remain ready', async () => {
    let nextIndex = 1;
    claimCacheInvalidations.mockImplementation(() =>
      Promise.resolve(Array.from({ length: 10 }, () => makeClaim(nextIndex++)))
    );

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      claimed: 50,
      completed: 50,
      failed: 0,
      deadLettersPresent: false,
    });
    expect(claimCacheInvalidations).toHaveBeenCalledTimes(5);
  });

  it('stops claiming when the invocation reaches the reserved time cutoff', async () => {
    const now = vi
      .spyOn(Date, 'now')
      .mockReturnValueOnce(1_000)
      .mockReturnValueOnce(1_000)
      .mockReturnValue(31_000);
    claimCacheInvalidations.mockResolvedValue([makeClaim(1), makeClaim(2)]);

    const response = await GET(request());
    now.mockRestore();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      claimed: 2,
      completed: 2,
      failed: 0,
      deadLettersPresent: false,
    });
    expect(claimCacheInvalidations).toHaveBeenCalledTimes(1);
  });

  it('reports deadLettersPresent=true while terminal dead letters exist', async () => {
    claimCacheInvalidations.mockResolvedValue([]);
    hasCacheInvalidationDeadLetters.mockResolvedValue(true);

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ deadLettersPresent: true });
  });

  it('fails closed when the dead-letter alert state cannot be read', async () => {
    claimCacheInvalidations.mockResolvedValue([]);
    hasCacheInvalidationDeadLetters.mockRejectedValue(
      new Error('database unavailable')
    );

    const response = await GET(request());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Failed to read invalidation alert state',
    });
  });
});
