import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockAfter } = vi.hoisted(() => ({
  mockAfter: vi.fn(),
}));

vi.mock('next/server', () => ({
  after: (...args: unknown[]) => mockAfter(...args),
}));

import { merchantZoneSchemaWarming } from './run-merchant-zone-schema-lookup';

describe('merchantZoneSchemaWarming', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    merchantZoneSchemaWarming.resetForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('registers the underlying zone promise directly with after() so a 150ms caller abort still populates the cache for the next request', async () => {
    let simulatedUseCacheEntry: string | null = null;
    const underlyingFetch = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          setTimeout(() => {
            simulatedUseCacheEntry = 'warmed-zone-rates';
            resolve(simulatedUseCacheEntry);
          }, 400);
        })
    );
    const cachedLoader = () =>
      simulatedUseCacheEntry
        ? Promise.resolve(simulatedUseCacheEntry)
        : underlyingFetch();

    const callerController = new AbortController();
    const firstCall = merchantZoneSchemaWarming.run(
      'm1|NG|NGN|500000',
      callerController.signal,
      cachedLoader
    );
    expect(mockAfter).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(150);
    callerController.abort();
    await expect(firstCall).rejects.toThrow(/aborted/i);

    const afterCallback = mockAfter.mock
      .calls[0]?.[0] as () => Promise<unknown>;
    let afterSettled = false;
    const trackedAfter = afterCallback().then(() => {
      afterSettled = true;
    });
    expect(afterSettled).toBe(false);

    await vi.advanceTimersByTimeAsync(300);
    await trackedAfter;
    expect(afterSettled).toBe(true);

    await expect(
      merchantZoneSchemaWarming.run('m1|NG|NGN|500000', undefined, cachedLoader)
    ).resolves.toBe('warmed-zone-rates');
    expect(underlyingFetch).toHaveBeenCalledTimes(1);
  });
});
