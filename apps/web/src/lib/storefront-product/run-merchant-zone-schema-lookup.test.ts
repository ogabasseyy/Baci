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

  it('keeps after() alive past the 800ms caller timeout so a 1,100ms cold zone load still populates use cache for the next request', async () => {
    let simulatedUseCacheEntry: string | null = null;
    const slowColdFetch = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          setTimeout(() => {
            simulatedUseCacheEntry = 'warmed-slow-zone-rates';
            resolve(simulatedUseCacheEntry);
          }, 1_100);
        })
    );
    const cachedLoader = () =>
      simulatedUseCacheEntry
        ? Promise.resolve(simulatedUseCacheEntry)
        : slowColdFetch();

    const firstCallRejection = expect(
      merchantZoneSchemaWarming.run('m1|NG|NGN|900000', undefined, cachedLoader)
    ).rejects.toThrow(/timeout/i);
    expect(mockAfter).toHaveBeenCalledTimes(1);

    const afterCallback = mockAfter.mock
      .calls[0]?.[0] as () => Promise<unknown>;
    let afterSettled = false;
    const trackedAfter = afterCallback().then(() => {
      afterSettled = true;
    });

    // At 850ms the caller's 800ms budget rejects, while detached after() stays alive
    await vi.advanceTimersByTimeAsync(850);
    await firstCallRejection;
    expect(afterSettled).toBe(false);
    expect(simulatedUseCacheEntry).toBeNull();

    // At 1,150ms the underlying cold load finishes and populates 'use cache'
    await vi.advanceTimersByTimeAsync(300);
    await trackedAfter;
    expect(afterSettled).toBe(true);
    expect(simulatedUseCacheEntry).toBe('warmed-slow-zone-rates');

    await expect(
      merchantZoneSchemaWarming.run('m1|NG|NGN|900000', undefined, cachedLoader)
    ).resolves.toBe('warmed-slow-zone-rates');
    expect(slowColdFetch).toHaveBeenCalledTimes(1);
  });

  it('completes detached background warming even when a cold zone load exceeds 2,500ms without discarding the result', async () => {
    let simulatedUseCacheEntry: string | null = null;
    const verySlowFetch = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          setTimeout(() => {
            simulatedUseCacheEntry = 'warmed-3000ms-zone-rates';
            resolve(simulatedUseCacheEntry);
          }, 3_000);
        })
    );
    const cachedLoader = () =>
      simulatedUseCacheEntry
        ? Promise.resolve(simulatedUseCacheEntry)
        : verySlowFetch();

    const firstCallRejection = expect(
      merchantZoneSchemaWarming.run(
        'm1|NG|NGN|1200000',
        undefined,
        cachedLoader
      )
    ).rejects.toThrow(/timeout/i);

    await vi.advanceTimersByTimeAsync(850);
    await firstCallRejection;
    expect(simulatedUseCacheEntry).toBeNull();

    // Advance past 3,000ms: detached promise finishes rather than aborting at 2,500ms
    await vi.advanceTimersByTimeAsync(2_200);
    expect(simulatedUseCacheEntry).toBe('warmed-3000ms-zone-rates');

    await expect(
      merchantZoneSchemaWarming.run(
        'm1|NG|NGN|1200000',
        undefined,
        cachedLoader
      )
    ).resolves.toBe('warmed-3000ms-zone-rates');
    expect(verySlowFetch).toHaveBeenCalledTimes(1);
  });
});
