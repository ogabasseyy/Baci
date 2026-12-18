import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpectedBrandAuthorityInventoryRejectionError } from '@/lib/storefront-category/brand-authority-inventory-rejection';
import { createStorefrontPdpSemanticReadCooldown } from '@/lib/storefront-product/storefront-pdp-semantic-read-cooldown-store';
import { runBrandAuthorityReadWithCooldown } from './run-brand-authority-read-with-cooldown';

describe('runBrandAuthorityReadWithCooldown', () => {
  const scope = 'merchant-1:smartphones:apple';
  const warningMessage = 'Failed to load brand authority inventory';
  const warningContext = {
    merchantId: 'merchant-1',
    categorySlug: 'smartphones',
  };

  let cooldown = createStorefrontPdpSemanticReadCooldown();

  beforeEach(() => {
    cooldown = createStorefrontPdpSemanticReadCooldown();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('returns null immediately without reading when the scope is cooling down', async () => {
    cooldown.markFailure(scope);
    const readInventory = vi.fn();

    await expect(
      runBrandAuthorityReadWithCooldown({
        cooldown,
        scope,
        timeoutMs: 1_000,
        readInventory,
        warningMessage,
        warningContext,
      })
    ).resolves.toBeNull();
    expect(readInventory).not.toHaveBeenCalled();
  });

  it.each([
    0,
    -50,
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ])('returns null without reading for invalid timeoutMs %s', async (timeoutMs) => {
    const readInventory = vi.fn();

    await expect(
      runBrandAuthorityReadWithCooldown({
        cooldown,
        scope,
        timeoutMs,
        readInventory,
        warningMessage,
        warningContext,
      })
    ).resolves.toBeNull();
    expect(readInventory).not.toHaveBeenCalled();
  });

  it('returns inventory on success and clears any prior cooldown state', async () => {
    const payload = { productCount: 5, products: [] };
    const clearSpy = vi.spyOn(cooldown, 'clear');
    const readInventory = vi.fn().mockResolvedValue(payload);

    await expect(
      runBrandAuthorityReadWithCooldown({
        cooldown,
        scope,
        timeoutMs: 1_000,
        readInventory,
        warningMessage,
        warningContext,
      })
    ).resolves.toBe(payload);
    expect(readInventory).toHaveBeenCalledTimes(1);
    expect(clearSpy).toHaveBeenCalledWith(scope);
    expect(cooldown.isCoolingDown(scope)).toBe(false);
  });

  it('triggers quiet cooldown on outer timeout and clears cooldown when a slow read settles later', async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let resolveSlow: (value: { ok: boolean }) => void = () => {};
    const readInventory = vi.fn(
      () =>
        new Promise<{ ok: boolean }>((resolve) => {
          resolveSlow = resolve;
        })
    );

    const pending = runBrandAuthorityReadWithCooldown({
      cooldown,
      scope,
      timeoutMs: 250,
      readInventory,
      warningMessage,
      warningContext,
    });
    await vi.advanceTimersByTimeAsync(250);
    await expect(pending).resolves.toBeNull();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(cooldown.isCoolingDown(scope)).toBe(true);

    resolveSlow({ ok: true });
    await vi.advanceTimersByTimeAsync(1);
    expect(cooldown.isCoolingDown(scope)).toBe(false);
  });

  it('clears timeout cooldown if a slow read later rejects with an expected rejection, but keeps it on late TimeoutError', async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let rejectLate: (error: unknown) => void = () => {};
    const readInventory = vi.fn(
      () =>
        new Promise<unknown>((_, reject) => {
          rejectLate = reject;
        })
    );

    const first = runBrandAuthorityReadWithCooldown({
      cooldown,
      scope,
      timeoutMs: 100,
      readInventory,
      warningMessage,
      warningContext,
    });
    await vi.advanceTimersByTimeAsync(100);
    await expect(first).resolves.toBeNull();
    expect(cooldown.isCoolingDown(scope)).toBe(true);

    rejectLate(new DOMException('timed out', 'TimeoutError'));
    await Promise.resolve();
    expect(cooldown.isCoolingDown(scope)).toBe(true);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(cooldown.isCoolingDown(scope)).toBe(false);

    const second = runBrandAuthorityReadWithCooldown({
      cooldown,
      scope,
      timeoutMs: 100,
      readInventory,
      warningMessage,
      warningContext,
    });
    await vi.advanceTimersByTimeAsync(100);
    await expect(second).resolves.toBeNull();
    expect(cooldown.isCoolingDown(scope)).toBe(true);

    rejectLate(
      new ExpectedBrandAuthorityInventoryRejectionError('Category unavailable')
    );
    await Promise.resolve();
    expect(cooldown.isCoolingDown(scope)).toBe(false);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('skips cooldown and console.warn on expected fail-closed rejections', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const readInventory = vi
      .fn()
      .mockRejectedValue(
        new ExpectedBrandAuthorityInventoryRejectionError(
          'Brand authority inventory exceeds complete-pool budget'
        )
      );

    await expect(
      runBrandAuthorityReadWithCooldown({
        cooldown,
        scope,
        timeoutMs: 1_000,
        readInventory,
        warningMessage,
        warningContext,
      })
    ).resolves.toBeNull();
    expect(cooldown.isCoolingDown(scope)).toBe(false);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('logs a warning once and engages cooldown on unexpected non-timeout errors', async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failure = new Error('database connection reset');
    const readInventory = vi.fn().mockRejectedValue(failure);

    await expect(
      runBrandAuthorityReadWithCooldown({
        cooldown,
        scope,
        timeoutMs: 1_000,
        readInventory,
        warningMessage,
        warningContext,
      })
    ).resolves.toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(warningMessage, {
      ...warningContext,
      error: failure,
    });
    expect(cooldown.isCoolingDown(scope)).toBe(true);

    await expect(
      runBrandAuthorityReadWithCooldown({
        cooldown,
        scope,
        timeoutMs: 1_000,
        readInventory,
        warningMessage,
        warningContext,
      })
    ).resolves.toBeNull();
    expect(readInventory).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});
