import { beforeEach, describe, expect, it, vi } from 'vitest';

const { ensureGoogleAdManagerBoot, ensureGoogleTag } = vi.hoisted(() => ({
  ensureGoogleAdManagerBoot: vi.fn(() => Promise.resolve()),
  ensureGoogleTag: vi.fn(() => window.googletag),
}));

vi.mock('./google-ad-bootstrap', () => ({
  ensureGoogleAdManagerBoot,
  ensureGoogleTag,
}));

import { mountEditorialOutOfPageAds } from './mount-editorial-out-of-page-ads';

describe('mountEditorialOutOfPageAds', () => {
  beforeEach(() => {
    ensureGoogleAdManagerBoot.mockClear();
    ensureGoogleTag.mockClear();
  });

  it('defines and displays bottom anchor and interstitial out-of-page slots, then destroys them on cleanup', async () => {
    const anchorSlot = { addService: vi.fn() };
    const interstitialSlot = { addService: vi.fn() };
    const pubads = {};
    const defineOutOfPageSlot = vi
      .fn()
      .mockReturnValueOnce(anchorSlot)
      .mockReturnValueOnce(interstitialSlot);
    const display = vi.fn();
    const destroySlots = vi.fn();

    window.googletag = {
      cmd: {
        push: (fn: () => void) => {
          fn();
          return 1;
        },
      },
      defineOutOfPageSlot,
      destroySlots,
      display,
      enums: {
        OutOfPageFormat: {
          BOTTOM_ANCHOR: 'BOTTOM_ANCHOR_ENUM',
          INTERSTITIAL: 'INTERSTITIAL_ENUM',
        },
      },
      pubads: () => pubads,
    } as unknown as typeof window.googletag;

    const cleanup = mountEditorialOutOfPageAds();
    await Promise.resolve();

    expect(ensureGoogleAdManagerBoot).toHaveBeenCalledOnce();
    expect(defineOutOfPageSlot).toHaveBeenCalledWith(
      '/23331099951/editorial_bottom_anchor',
      'BOTTOM_ANCHOR_ENUM'
    );
    expect(defineOutOfPageSlot).toHaveBeenCalledWith(
      '/23331099951/editorial_interstitial',
      'INTERSTITIAL_ENUM'
    );
    expect(anchorSlot.addService).toHaveBeenCalledWith(pubads);
    expect(interstitialSlot.addService).toHaveBeenCalledWith(pubads);
    expect(display).toHaveBeenCalledTimes(2);

    cleanup();
    expect(destroySlots).toHaveBeenCalledWith([anchorSlot, interstitialSlot]);
  });

  it('skips slot registration if cleanup runs before GPT finishes booting', async () => {
    let resolveBoot: (() => void) | undefined;
    ensureGoogleAdManagerBoot.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveBoot = resolve;
        })
    );
    const defineOutOfPageSlot = vi.fn();
    window.googletag = {
      cmd: { push: (fn: () => void) => fn() },
      defineOutOfPageSlot,
    } as unknown as typeof window.googletag;

    const cleanup = mountEditorialOutOfPageAds();
    cleanup();
    resolveBoot?.();
    await Promise.resolve();

    expect(defineOutOfPageSlot).not.toHaveBeenCalled();
  });
});
