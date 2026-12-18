import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

function request() {
  return new Request(
    'https://app.usebaci.com/api/cron/drain-cache-invalidations',
    { headers: { Authorization: 'Bearer cron-secret' } }
  );
}

describe('cache invalidation dead-letter alert cache', () => {
  const claimCacheInvalidations = vi.fn();
  const finishCacheInvalidation = vi.fn();
  const hasCacheInvalidationDeadLetters = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-01T00:00:00.000Z'));
    vi.clearAllMocks();
    vi.stubEnv('CRON_SECRET', 'cron-secret');
    mocks.createCacheInvalidationWriter.mockReturnValue({
      claimCacheInvalidations,
      finishCacheInvalidation,
      hasCacheInvalidationDeadLetters,
    });
    claimCacheInvalidations.mockResolvedValue([]);
    finishCacheInvalidation.mockResolvedValue(true);
    hasCacheInvalidationDeadLetters.mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns durable dead-letter visibility without emitting an HTTP alert', async () => {
    const first = await GET(request());
    const second = await GET(request());

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    await expect(first.json()).resolves.toMatchObject({
      deadLettersPresent: true,
    });
    await expect(second.json()).resolves.toMatchObject({
      deadLettersPresent: true,
    });
    expect(hasCacheInvalidationDeadLetters).toHaveBeenCalledTimes(2);
  });

  it('reflects remediation and later dead-letter transitions', async () => {
    const alertStates = [true, false, true];
    hasCacheInvalidationDeadLetters.mockImplementation(() =>
      Promise.resolve(alertStates.shift())
    );

    const first = await GET(request());
    const second = await GET(request());
    const third = await GET(request());
    await expect(first.json()).resolves.toMatchObject({
      deadLettersPresent: true,
    });
    await expect(second.json()).resolves.toMatchObject({
      deadLettersPresent: false,
    });
    await expect(third.json()).resolves.toMatchObject({
      deadLettersPresent: true,
    });

    expect(hasCacheInvalidationDeadLetters).toHaveBeenCalledTimes(3);
  });
});
