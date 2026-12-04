import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CookiePreferences } from '@/components/storefront/cookie-consent-types';

const mockUsePathname = vi.fn(() => '/ogabassey/blog/iphone-17');
const mockUseCookieConsent = vi.fn<() => CookiePreferences | null>(() => null);
const mockSetGoogleAdManagerPath = vi.fn();
const mockStopLifecycleObserver = vi.fn();
const mockObserveGptPageLifecycle = vi.fn(() => mockStopLifecycleObserver);
const mockCleanupAnchor = vi.fn();
const mockCleanupInterstitial = vi.fn();
const mockMountEditorialOutOfPageAds = vi.fn(
  ({ includeAnchor }: { includeAnchor?: boolean } = {}) =>
    includeAnchor ? mockCleanupAnchor : mockCleanupInterstitial
);

vi.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
}));

vi.mock('@/components/storefront/use-cookie-consent', () => ({
  useCookieConsent: () => mockUseCookieConsent(),
}));

vi.mock('./gpt-tag-configuration', () => ({
  setGoogleAdManagerPath: (pathname?: string | null) =>
    mockSetGoogleAdManagerPath(pathname),
}));

vi.mock('./gpt-page-lifecycle', () => ({
  observeGptPageLifecycle: () => mockObserveGptPageLifecycle(),
}));

vi.mock('./mount-editorial-out-of-page-ads', () => ({
  mountEditorialOutOfPageAds: (options?: {
    includeAnchor?: boolean;
    includeInterstitial?: boolean;
  }) => mockMountEditorialOutOfPageAds(options),
}));

import { GoogleAdManager } from './GoogleAdManager';

describe('GoogleAdManager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockUsePathname.mockReset();
    mockUsePathname.mockReturnValue('/ogabassey/blog/iphone-17');
    mockUseCookieConsent.mockReset();
    mockUseCookieConsent.mockReturnValue(null);
    mockSetGoogleAdManagerPath.mockClear();
    mockStopLifecycleObserver.mockClear();
    mockObserveGptPageLifecycle.mockClear();
    mockCleanupAnchor.mockClear();
    mockCleanupInterstitial.mockClear();
    mockMountEditorialOutOfPageAds.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('withholds the bottom anchor while cookie consent is unanswered, mounts it once consent settles, and cleans up on shopping routes', async () => {
    const { rerender, unmount } = render(
      <GoogleAdManager merchantSlug="ogabassey" />
    );

    expect(mockObserveGptPageLifecycle).toHaveBeenCalledOnce();
    expect(mockMountEditorialOutOfPageAds).not.toHaveBeenCalled();

    act(() => {
      fireEvent.scroll(window);
      vi.advanceTimersByTime(300);
    });

    await act(() => vi.dynamicImportSettled());

    // Only interstitial mounts while cookie consent is unanswered (`null`).
    expect(mockMountEditorialOutOfPageAds).toHaveBeenCalledTimes(1);
    expect(mockMountEditorialOutOfPageAds).toHaveBeenCalledWith({
      includeAnchor: false,
      includeInterstitial: true,
    });

    // Shopper resolves cookie consent -> bottom anchor mounts after 250ms settle.
    mockUseCookieConsent.mockReturnValue({
      analytics: false,
      functional: false,
      marketing: false,
      necessary: true,
    });
    rerender(<GoogleAdManager merchantSlug="ogabassey" />);

    act(() => {
      vi.advanceTimersByTime(250);
    });

    await act(() => vi.dynamicImportSettled());

    expect(mockMountEditorialOutOfPageAds).toHaveBeenCalledWith({
      includeAnchor: true,
      includeInterstitial: false,
    });

    // Navigating to a shopping route tears down both out-of-page slots.
    mockUsePathname.mockReturnValue('/ogabassey/smartphones');
    rerender(<GoogleAdManager merchantSlug="ogabassey" />);

    expect(mockCleanupInterstitial).toHaveBeenCalledOnce();
    expect(mockCleanupAnchor).toHaveBeenCalledOnce();

    unmount();
    expect(mockStopLifecycleObserver).toHaveBeenCalledOnce();
  });

  it('never mounts editorial out-of-page ads for third-party merchants', () => {
    mockUseCookieConsent.mockReturnValue({
      analytics: true,
      functional: true,
      marketing: true,
      necessary: true,
    });

    render(<GoogleAdManager merchantSlug="other-merchant" />);

    act(() => {
      fireEvent.scroll(window);
      vi.advanceTimersByTime(300);
    });

    expect(mockMountEditorialOutOfPageAds).not.toHaveBeenCalled();
  });

  it('does not mount editorial out-of-page ads on idle without user interaction or scroll', () => {
    mockUseCookieConsent.mockReturnValue({
      analytics: true,
      functional: true,
      marketing: true,
      necessary: true,
    });

    render(<GoogleAdManager merchantSlug="ogabassey" />);

    act(() => {
      window.dispatchEvent(new Event('load'));
      vi.advanceTimersByTime(15_000);
    });

    expect(mockMountEditorialOutOfPageAds).not.toHaveBeenCalled();
  });
});
