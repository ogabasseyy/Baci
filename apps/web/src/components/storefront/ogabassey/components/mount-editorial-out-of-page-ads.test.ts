import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
    document.body.replaceChildren();
  });

  afterEach(() => {
    document.body.replaceChildren();
  });

  it('defines requested out-of-page slots and destroys them on cleanup', async () => {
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

    expect(defineOutOfPageSlot).toHaveBeenCalledWith(
      '/23331099951/editorial_bottom_anchor',
      'BOTTOM_ANCHOR_ENUM'
    );
    expect(defineOutOfPageSlot).toHaveBeenCalledWith(
      '/23331099951/editorial_interstitial',
      'INTERSTITIAL_ENUM'
    );
    expect(display).toHaveBeenCalledTimes(2);

    cleanup();
    expect(destroySlots).toHaveBeenCalledWith([anchorSlot, interstitialSlot]);
  });

  it('suppresses the bottom anchor when the cookie consent dialog is still open in the DOM', async () => {
    const banner = document.createElement('div');
    banner.setAttribute('data-storefront-cookie-consent', '');
    document.body.appendChild(banner);

    const interstitialSlot = { addService: vi.fn() };
    const defineOutOfPageSlot = vi.fn(() => interstitialSlot);

    window.googletag = {
      cmd: { push: (fn: () => void) => fn() },
      defineOutOfPageSlot,
      display: vi.fn(),
      enums: {
        OutOfPageFormat: {
          BOTTOM_ANCHOR: 'BOTTOM_ANCHOR_ENUM',
          INTERSTITIAL: 'INTERSTITIAL_ENUM',
        },
      },
      pubads: () => ({}),
    } as unknown as typeof window.googletag;

    mountEditorialOutOfPageAds({ includeAnchor: true, includeInterstitial: true });
    await Promise.resolve();

    expect(defineOutOfPageSlot).toHaveBeenCalledTimes(1);
    expect(defineOutOfPageSlot).toHaveBeenCalledWith(
      '/23331099951/editorial_interstitial',
      'INTERSTITIAL_ENUM'
    );
  });

  it('aborts pending GPT boot when cleaned up before boot resolves', () => {
    ensureGoogleAdManagerBoot.mockImplementationOnce(
      () => new Promise<void>(() => undefined)
    );

    const cleanup = mountEditorialOutOfPageAds();
    expect(ensureGoogleAdManagerBoot).toHaveBeenCalledOnce();
    const firstCall = ensureGoogleAdManagerBoot.mock.calls[0] as unknown as [
      { signal?: AbortSignal }?,
    ];
    const bootSignal = firstCall?.[0]?.signal;
    expect(bootSignal?.aborted).toBe(false);

    cleanup();
    expect(bootSignal?.aborted).toBe(true);
  });
});
