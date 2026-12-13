import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { HeroAdSlide } from './HeroAdSlide';

jest.mock('react-native-google-mobile-ads', () => ({
  BannerAd: 'BannerAd',
  BannerAdSize: {
    LARGE_ANCHORED_ADAPTIVE_BANNER: 'large-anchored-adaptive-banner',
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

const props = {
  height: 120,
  isVisible: true,
  placement: 'HOME_STRIP' as const,
  screenWidth: 390,
  unitId: 'test-hero-unit',
};

describe('HeroAdSlide', () => {
  it('renders the home banner while the drawer is closed', () => {
    // Arrange & Act
    mockDrawerOpen = false;
    render(<HeroAdSlide {...props} />);

    // Assert
    expect(screen.getByTestId('hero-ad-slide')).toBeTruthy();
    expect(screen.UNSAFE_getByType('BannerAd' as never)).toBeTruthy();
  });

  it('withholds the banner while the slide is offscreen', () => {
    // Regression: the list eagerly renders its initial batch, so an
    // offscreen slide must not construct its native banner. The same-size
    // placeholder keeps paging layout stable.
    // Arrange & Act
    mockDrawerOpen = false;
    render(<HeroAdSlide {...props} isVisible={false} />);

    // Assert
    expect(screen.getByTestId('hero-ad-slide')).toBeTruthy();
    expect(screen.UNSAFE_queryByType('BannerAd' as never)).toBeNull();
  });

  it('keeps the fixed-size placeholder while the drawer is open', () => {
    // Regression: the carousel still carries the ad slide and page offset,
    // so suspension must withhold the banner without collapsing the child
    // (which would jump the visible hero when the drawer closes).
    // Arrange & Act
    mockDrawerOpen = true;
    mockDrawerCovering = true;
    try {
      render(<HeroAdSlide {...props} />);

      // Assert
      expect(screen.getByTestId('hero-ad-slide')).toBeTruthy();
      expect(screen.UNSAFE_queryByType('BannerAd' as never)).toBeNull();
    } finally {
      mockDrawerOpen = false;
      mockDrawerCovering = false;
    }
  });

  it('withholds the banner through an interrupted drawer opening', () => {
    // Regression: closing before the opening animation completes leaves
    // isOpen false while the drawer visibly slides away — the banner must
    // stay withheld until close-complete.
    // Arrange & Act
    mockDrawerOpen = false;
    mockDrawerCovering = true;
    try {
      render(<HeroAdSlide {...props} />);

      // Assert
      expect(screen.getByTestId('hero-ad-slide')).toBeTruthy();
      expect(screen.UNSAFE_queryByType('BannerAd' as never)).toBeNull();
    } finally {
      mockDrawerCovering = false;
    }
  });

  it('keeps the fixed-size placeholder when the route is not focused', () => {
    // Regression: a pushed route keeps this screen mounted, so an
    // unfocused route withholds the banner but must not collapse the
    // slide the carousel still accounts for.
    // Arrange & Act
    mockIsFocused = false;
    try {
      render(<HeroAdSlide {...props} />);

      // Assert
      expect(screen.getByTestId('hero-ad-slide')).toBeTruthy();
      expect(screen.UNSAFE_queryByType('BannerAd' as never)).toBeNull();
    } finally {
      mockIsFocused = true;
    }
  });

  it('keeps the fixed-size placeholder while the chat modal is open', () => {
    // Regression: the full-screen chat modal leaves the route focused,
    // so chat needs its own gate — the banner withholds without
    // collapsing the slide the carousel still accounts for.
    // Arrange & Act
    mockIsChatOpen = true;
    try {
      render(<HeroAdSlide {...props} />);

      // Assert
      expect(screen.getByTestId('hero-ad-slide')).toBeTruthy();
      expect(screen.UNSAFE_queryByType('BannerAd' as never)).toBeNull();
    } finally {
      mockIsChatOpen = false;
    }
  });

  it('passes screenWidth and records errorCode when HOME_STRIP fails to load', () => {
    const { trackEvent } = jest.requireMock('@/services/analytics-core') as {
      trackEvent: jest.Mock;
    };
    trackEvent.mockClear();
    const onAdFailedToLoad = jest.fn();

    render(<HeroAdSlide {...props} onAdFailedToLoad={onAdFailedToLoad} />);

    const bannerProps = screen.UNSAFE_getByType('BannerAd' as never).props as {
      width?: number;
      onAdFailedToLoad: (error: Error) => void;
    };
    expect(bannerProps.width).toBe(390);

    const error = Object.assign(new Error('no-fill'), {
      code: 'googleMobileAds/no-fill',
    });
    bannerProps.onAdFailedToLoad(error);

    expect(trackEvent).toHaveBeenCalledWith('mobile_ad_failed', {
      errorCode: 'googleMobileAds/no-fill',
      format: 'banner',
      placement: 'HOME_STRIP',
    });
    expect(onAdFailedToLoad).toHaveBeenCalledTimes(1);
  });

  it('preserves an impressed slide on refresh failure but resets impression state when screenWidth changes', () => {
    const { trackEvent } = jest.requireMock('@/services/analytics-core') as {
      trackEvent: jest.Mock;
    };
    trackEvent.mockClear();
    const onAdFailedToLoad = jest.fn();

    const { rerender } = render(
      <HeroAdSlide {...props} onAdFailedToLoad={onAdFailedToLoad} />
    );

    const initialBannerProps = screen.UNSAFE_getByType('BannerAd' as never)
      .props as {
      onAdImpression: () => void;
      onAdFailedToLoad: (error: Error) => void;
    };
    initialBannerProps.onAdImpression();
    initialBannerProps.onAdFailedToLoad(
      Object.assign(new Error('no-fill'), { code: 'googleMobileAds/no-fill' })
    );

    expect(onAdFailedToLoad).not.toHaveBeenCalled();
    expect(trackEvent).toHaveBeenCalledWith('mobile_ad_failed', {
      afterImpression: true,
      errorCode: 'googleMobileAds/no-fill',
      format: 'banner',
      placement: 'HOME_STRIP',
    });

    trackEvent.mockClear();
    rerender(
      <HeroAdSlide
        {...props}
        onAdFailedToLoad={onAdFailedToLoad}
        screenWidth={430}
      />
    );

    const resizedBannerProps = screen.UNSAFE_getByType('BannerAd' as never)
      .props as {
      width?: number;
      onAdFailedToLoad: (error: Error) => void;
    };
    expect(resizedBannerProps.width).toBe(430);
    resizedBannerProps.onAdFailedToLoad(
      Object.assign(new Error('no-fill'), { code: 'googleMobileAds/no-fill' })
    );

    expect(onAdFailedToLoad).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith('mobile_ad_failed', {
      errorCode: 'googleMobileAds/no-fill',
      format: 'banner',
      placement: 'HOME_STRIP',
    });
  });
});
