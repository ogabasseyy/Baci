import { describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { getMobileAdUnitId } from '@/config/mobile-ad-placements';
import { useMobileAdsReadiness } from '@/hooks/use-mobile-ads-readiness';
import { AdSlot } from './AdSlot';

jest.mock('@/hooks/use-mobile-ads-readiness', () => ({
  useMobileAdsReadiness: jest.fn(() => ({
    canRequestAds: true,
    initialized: true,
  })),
}));

const mockUseMobileAdsReadiness = jest.mocked(useMobileAdsReadiness);

jest.mock('@/config/mobile-ad-placements', () => {
  const actual = jest.requireActual('@/config/mobile-ad-placements') as Record<
    string,
    unknown
  >;
  return {
    ...actual,
    getMobileAdUnitId: jest.fn(actual.getMobileAdUnitId as () => unknown),
  };
});

jest.mock('react-native-google-mobile-ads', () => ({
  BannerAd: 'BannerAd',
  BannerAdSize: {
    ANCHORED_ADAPTIVE_BANNER: 'anchored-adaptive-banner',
    INLINE_ADAPTIVE_BANNER: 'inline-adaptive-banner',
  },
}));
jest.mock('@/services/analytics-core', () => ({
  trackEvent: jest.fn(),
}));

let mockDrawerOpen = false;
let mockDrawerCovering = false;
jest.mock('@/stores/drawer-store', () => ({
  useDrawerStore: (
    selector: (state: { isOpen: boolean; isCovering: boolean }) => boolean
  ) => selector({ isOpen: mockDrawerOpen, isCovering: mockDrawerCovering }),
}));

let mockIsFocused = true;
jest.mock('expo-router', () => ({
  useIsFocused: () => mockIsFocused,
}));

let mockIsChatOpen = false;
jest.mock('@/stores/ui-store', () => ({
  useUIStore: (selector: (state: { isChatOpen: boolean }) => boolean) =>
    selector({ isChatOpen: mockIsChatOpen }),
}));

const ORIGINAL_ENV = process.env.EXPO_PUBLIC_MOBILE_ADS_ENABLED;

function setAdsEnabled(value: string | undefined) {
  if (value === undefined) {
    delete process.env.EXPO_PUBLIC_MOBILE_ADS_ENABLED;
  } else {
    process.env.EXPO_PUBLIC_MOBILE_ADS_ENABLED = value;
  }
}

function measureSlot(testID: string, width: number) {
  fireEvent(screen.getByTestId(testID), 'layout', {
    nativeEvent: { layout: { height: 60, width, x: 0, y: 0 } },
  });
}

describe('AdSlot', () => {
  it('renders nothing while ads are disabled', () => {
    setAdsEnabled(undefined);
    const { toJSON } = render(<AdSlot placement="CART_MPU" />);
    expect(toJSON()).toBeNull();
    setAdsEnabled(ORIGINAL_ENV);
  });

  it('renders the sponsored banner slot for a placement', () => {
    setAdsEnabled('true');
    render(<AdSlot placement="CART_MPU" />);
    measureSlot('ad-slot-cart-mpu', 320);
    expect(screen.getByLabelText('Sponsored advertisement')).toBeTruthy();
    // The slot must not be a single accessibility element: that would
    // hide the native banner's own content from screen readers.
    expect(
      screen.getByLabelText('Sponsored advertisement').props.accessible
    ).not.toBe(true);
    expect(screen.getByText('Sponsored')).toBeTruthy();
    expect(screen.getByTestId('ad-slot-cart-mpu')).toBeTruthy();
    setAdsEnabled(ORIGINAL_ENV);
  });

  it('uses INLINE_ADAPTIVE_BANNER for inline placements and ANCHORED_ADAPTIVE_BANNER for edge slots', () => {
    setAdsEnabled('true');
    const { unmount } = render(<AdSlot placement="PRODUCT_GRID_IN_FEED" />);
    measureSlot('ad-slot-product-grid-in-feed', 360);
    expect(
      (screen.UNSAFE_getByType('BannerAd' as never).props as { size: string })
        .size
    ).toBe('inline-adaptive-banner');
    unmount();

    render(<AdSlot placement="FOOTER_ANCHOR" />);
    measureSlot('ad-slot-footer-anchor', 360);
    expect(
      (screen.UNSAFE_getByType('BannerAd' as never).props as { size: string })
        .size
    ).toBe('anchored-adaptive-banner');
    setAdsEnabled(ORIGINAL_ENV);
  });

  it('renders nothing until consent is ready', () => {
    mockUseMobileAdsReadiness.mockReturnValueOnce({
      canRequestAds: false,
      initialized: false,
    });
    setAdsEnabled('true');
    const { toJSON } = render(<AdSlot placement="CART_MPU" />);
    expect(toJSON()).toBeNull();
    setAdsEnabled(ORIGINAL_ENV);
  });

  it('renders nothing instead of crashing when the registry rejects the placement', () => {
    jest.mocked(getMobileAdUnitId).mockImplementationOnce(() => {
      throw new Error('[mobile-ads] missing unit ID');
    });
    setAdsEnabled('true');
    const { toJSON } = render(<AdSlot placement="CART_MPU" />);
    expect(toJSON()).toBeNull();
    setAdsEnabled(ORIGINAL_ENV);
  });

  describe('bugfix: banner cropped inside hosts narrower than the device', () => {
    it('requests no banner until the slot width is measured', () => {
      setAdsEnabled('true');
      render(<AdSlot placement="FOOTER_ANCHOR" />);

      expect(screen.UNSAFE_queryByType('BannerAd' as never)).toBeNull();
      setAdsEnabled(ORIGINAL_ENV);
    });

    it('is not announced to screen readers until it is measured', () => {
      setAdsEnabled('true');
      render(<AdSlot placement="FOOTER_ANCHOR" />);

      expect(screen.queryByLabelText('Sponsored advertisement')).toBeNull();
      measureSlot('ad-slot-footer-anchor', 320);
      expect(screen.getByLabelText('Sponsored advertisement')).toBeTruthy();
      setAdsEnabled(ORIGINAL_ENV);
    });

    it('shows no Sponsored label until the slot width is measured', () => {
      setAdsEnabled('true');
      render(<AdSlot placement="FOOTER_ANCHOR" />);

      expect(screen.queryByText('Sponsored')).toBeNull();
      measureSlot('ad-slot-footer-anchor', 320);
      expect(screen.getByText('Sponsored')).toBeTruthy();
      setAdsEnabled(ORIGINAL_ENV);
    });

    it('keeps the same banner when the width only jitters by a few points', () => {
      setAdsEnabled('true');
      render(<AdSlot placement="FOOTER_ANCHOR" />);

      measureSlot('ad-slot-footer-anchor', 320);
      measureSlot('ad-slot-footer-anchor', 323);

      const banner = screen.UNSAFE_getByType('BannerAd' as never);
      expect((banner.props as { width: number }).width).toBe(320);
      setAdsEnabled(ORIGINAL_ENV);
    });

    it('sizes the banner to the measured slot width, not the device width', () => {
      setAdsEnabled('true');
      render(<AdSlot placement="FOOTER_ANCHOR" />);

      measureSlot('ad-slot-footer-anchor', 321.6);

      const banner = screen.UNSAFE_getByType('BannerAd' as never);
      expect((banner.props as { width: number }).width).toBe(321);
      setAdsEnabled(ORIGINAL_ENV);
    });
  });

  it('remounts the banner with a fresh request when the slot width changes', () => {
    setAdsEnabled('true');
    render(<AdSlot placement="FOOTER_ANCHOR" />);

    measureSlot('ad-slot-footer-anchor', 320);
    const first = screen.UNSAFE_getByType('BannerAd' as never);
    measureSlot('ad-slot-footer-anchor', 402);
    const second = screen.UNSAFE_getByType('BannerAd' as never);

    expect(second).not.toBe(first);
    expect((second.props as { width: number }).width).toBe(402);
    setAdsEnabled(ORIGINAL_ENV);
  });

  it('unmounts the slot when the banner fails to load instead of keeping a blank frame', () => {
    // Regression: a no-fill or load error must remove the whole slot
    // (label and reserved frame), not just record telemetry.
    setAdsEnabled('true');
    render(<AdSlot placement="CART_MPU" />);

    measureSlot('ad-slot-cart-mpu', 320);
    const banner = screen.UNSAFE_getByType('BannerAd' as never);
    act(() => {
      (
        banner.props as {
          onAdFailedToLoad: (error: Error) => void;
        }
      ).onAdFailedToLoad(new Error('no-fill'));
    });

    expect(screen.queryByTestId('ad-slot-cart-mpu')).toBeNull();
    expect(screen.queryByText('Sponsored')).toBeNull();
    setAdsEnabled(ORIGINAL_ENV);
  });

  it('keeps an already-impressed banner mounted and tags refresh failures with afterImpression', () => {
    const { trackEvent } = jest.requireMock('@/services/analytics-core') as {
      trackEvent: jest.Mock;
    };
    trackEvent.mockClear();
    setAdsEnabled('true');
    render(<AdSlot placement="PRODUCT_GRID_MPU" />);

    measureSlot('ad-slot-product-grid-mpu', 320);
    const banner = screen.UNSAFE_getByType('BannerAd' as never);
    act(() => {
      (banner.props as { onAdImpression: () => void }).onAdImpression();
    });
    const refreshError = Object.assign(new Error('no-fill'), {
      code: 'googleMobileAds/error-code-no-fill',
    });
    act(() => {
      (
        banner.props as { onAdFailedToLoad: (error: Error) => void }
      ).onAdFailedToLoad(refreshError);
    });

    expect(screen.getByTestId('ad-slot-product-grid-mpu')).toBeTruthy();
    expect(trackEvent).toHaveBeenCalledWith('mobile_ad_failed', {
      afterImpression: true,
      errorCode: 'googleMobileAds/error-code-no-fill',
      format: 'banner',
      placement: 'PRODUCT_GRID_MPU',
    });
    setAdsEnabled(ORIGINAL_ENV);
  });

  it('suspends page slots while the drawer is open so only the drawer slot requests', () => {
    // Regression: the drawer owns FOOTER_ANCHOR while open, so page-level
    // slots must unmount (no parallel requests, no hidden-slot impressions).
    setAdsEnabled('true');
    mockDrawerOpen = true;
    mockDrawerCovering = true;
    try {
      const { toJSON } = render(<AdSlot placement="FOOTER_ANCHOR" />);
      expect(toJSON()).toBeNull();
    } finally {
      mockDrawerOpen = false;
      mockDrawerCovering = false;
      setAdsEnabled(ORIGINAL_ENV);
    }
  });

  it('suspends page slots through an interrupted drawer opening', () => {
    // Regression: closing before the opening animation completes leaves
    // isOpen false while the drawer visibly slides away — page slots must
    // stay unmounted until close-complete, not just while fully open.
    setAdsEnabled('true');
    mockDrawerOpen = false;
    mockDrawerCovering = true;
    try {
      const { toJSON } = render(<AdSlot placement="CART_MPU" />);
      expect(toJSON()).toBeNull();
    } finally {
      mockDrawerCovering = false;
      setAdsEnabled(ORIGINAL_ENV);
    }
  });

  it('keeps the drawer-owned slot mounted while the drawer is open', () => {
    setAdsEnabled('true');
    mockDrawerOpen = true;
    mockDrawerCovering = true;
    try {
      render(<AdSlot placement="FOOTER_ANCHOR" visibleWhileDrawerOpen />);
      expect(screen.getByTestId('ad-slot-footer-anchor')).toBeTruthy();
    } finally {
      mockDrawerOpen = false;
      mockDrawerCovering = false;
      setAdsEnabled(ORIGINAL_ENV);
    }
  });

  it('renders nothing when the route is not focused so hidden screens cannot request', () => {
    // Regression: a pushed route keeps the previous screen mounted, so a
    // consent/SDK initialization resolving after navigation must not mount
    // a banner on the hidden screen.
    setAdsEnabled('true');
    mockIsFocused = false;
    try {
      const { toJSON } = render(<AdSlot placement="CART_MPU" />);
      expect(toJSON()).toBeNull();
    } finally {
      mockIsFocused = true;
      setAdsEnabled(ORIGINAL_ENV);
    }
  });

  it('suspends slots behind the chat modal even while the route stays focused', () => {
    setAdsEnabled('true');
    mockIsChatOpen = true;
    try {
      const { toJSON } = render(<AdSlot placement="CART_MPU" />);
      expect(toJSON()).toBeNull();
      const { toJSON: drawerOwned } = render(
        <AdSlot placement="FOOTER_ANCHOR" visibleWhileDrawerOpen />
      );
      expect(drawerOwned()).toBeNull();
    } finally {
      mockIsChatOpen = false;
      setAdsEnabled(ORIGINAL_ENV);
    }
  });
});
