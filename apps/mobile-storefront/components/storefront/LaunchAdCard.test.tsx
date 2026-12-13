import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { LaunchAdCard } from './LaunchAdCard';

jest.mock('react-native-google-mobile-ads', () => ({
  BannerAd: 'BannerAd',
  BannerAdSize: {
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

const props = {
  cardWidth: 168,
  colors: {
    border: '#e5e5e5',
    card: '#ffffff',
    textSecondary: '#666666',
  },
  isVisible: true,
  placement: 'PRODUCT_GRID_MPU' as const,
  unitId: 'test-launch-unit',
};

describe('LaunchAdCard', () => {
  it('renders the carousel ad while the drawer is closed', () => {
    // Arrange & Act
    mockDrawerOpen = false;
    render(<LaunchAdCard {...props} />);

    // Assert
    expect(screen.getByTestId('launch-ad-card')).toBeTruthy();
    expect(screen.UNSAFE_getByType('BannerAd' as never)).toBeTruthy();
  });

  it('sizes the banner to the card width instead of the full screen', () => {
    // Regression: an anchored creative resolves for the full screen width
    // and clips horizontally under the card width, padding, and overflow.
    // Arrange & Act
    render(<LaunchAdCard {...props} />);

    // Assert
    const banner = screen.UNSAFE_getByType('BannerAd' as never) as {
      props: { maxHeight?: number; size?: unknown; width?: number };
    };
    expect(banner.props.size).toBe('inline-adaptive-banner');
    expect(banner.props.width).toBe(152);
    expect(banner.props.maxHeight).toBe(132);
  });

  it('records errorCode when the launch card banner fails to load', () => {
    const { trackEvent } = jest.requireMock('@/services/analytics-core') as {
      trackEvent: jest.Mock;
    };
    trackEvent.mockClear();
    const onAdFailedToLoad = jest.fn();

    render(<LaunchAdCard {...props} onAdFailedToLoad={onAdFailedToLoad} />);

    const bannerProps = screen.UNSAFE_getByType('BannerAd' as never).props as {
      onAdFailedToLoad: (error: Error) => void;
    };
    const error = Object.assign(new Error('internal'), {
      code: 'googleMobileAds/error-code-internal-error',
    });
    bannerProps.onAdFailedToLoad(error);

    expect(trackEvent).toHaveBeenCalledWith('mobile_ad_failed', {
      errorCode: 'googleMobileAds/error-code-internal-error',
      format: 'banner',
      placement: 'PRODUCT_GRID_MPU',
    });
    expect(onAdFailedToLoad).toHaveBeenCalledTimes(1);
  });

  it('preserves an impressed card on refresh failure but resets impression state when cardWidth changes', () => {
    const { trackEvent } = jest.requireMock('@/services/analytics-core') as {
      trackEvent: jest.Mock;
    };
    trackEvent.mockClear();
    const onAdFailedToLoad = jest.fn();

    const { rerender } = render(
      <LaunchAdCard {...props} onAdFailedToLoad={onAdFailedToLoad} />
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
      placement: 'PRODUCT_GRID_MPU',
    });

    trackEvent.mockClear();
    rerender(
      <LaunchAdCard
        {...props}
        cardWidth={200}
        onAdFailedToLoad={onAdFailedToLoad}
      />
    );

    const resizedBannerProps = screen.UNSAFE_getByType('BannerAd' as never)
      .props as {
      width?: number;
      onAdFailedToLoad: (error: Error) => void;
    };
    expect(resizedBannerProps.width).toBe(184);
    resizedBannerProps.onAdFailedToLoad(
      Object.assign(new Error('no-fill'), { code: 'googleMobileAds/no-fill' })
    );

    expect(onAdFailedToLoad).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith('mobile_ad_failed', {
      errorCode: 'googleMobileAds/no-fill',
      format: 'banner',
      placement: 'PRODUCT_GRID_MPU',
    });
  });

  it('withholds the banner while the card is offscreen', () => {
    // Regression: the list eagerly renders its initial batch, so an
    // offscreen card must not construct its native banner. The same-size
    // placeholder keeps list layout stable.
    // Arrange & Act
    mockDrawerOpen = false;
    render(<LaunchAdCard {...props} isVisible={false} />);

    // Assert
    expect(screen.getByTestId('launch-ad-card')).toBeTruthy();
    expect(screen.UNSAFE_queryByType('BannerAd' as never)).toBeNull();
  });

  it('keeps the fixed-size placeholder while the drawer is open', () => {
    // Regression: the carousel still carries the ad sentinel and offset,
    // so suspension must withhold the banner without collapsing the child
    // (which would jump the visible product when the drawer closes).
    // Arrange & Act
    mockDrawerOpen = true;
    mockDrawerCovering = true;
    try {
      render(<LaunchAdCard {...props} />);

      // Assert
      expect(screen.getByTestId('launch-ad-card')).toBeTruthy();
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
      render(<LaunchAdCard {...props} />);

      // Assert
      expect(screen.getByTestId('launch-ad-card')).toBeTruthy();
      expect(screen.UNSAFE_queryByType('BannerAd' as never)).toBeNull();
    } finally {
      mockDrawerCovering = false;
    }
  });

  it('keeps the fixed-size placeholder when the route is not focused', () => {
    // Regression: a pushed route keeps this screen mounted, so an
    // unfocused route withholds the banner but must not collapse the
    // card the scrolled carousel still accounts for.
    // Arrange & Act
    mockIsFocused = false;
    try {
      render(<LaunchAdCard {...props} />);

      // Assert
      expect(screen.getByTestId('launch-ad-card')).toBeTruthy();
      expect(screen.UNSAFE_queryByType('BannerAd' as never)).toBeNull();
    } finally {
      mockIsFocused = true;
    }
  });

  it('keeps the fixed-size placeholder while the chat modal is open', () => {
    // Regression: the full-screen chat modal leaves the route focused,
    // so chat needs its own gate — the banner withholds without
    // collapsing the card the scrolled carousel still accounts for.
    // Arrange & Act
    mockIsChatOpen = true;
    try {
      render(<LaunchAdCard {...props} />);

      // Assert
      expect(screen.getByTestId('launch-ad-card')).toBeTruthy();
      expect(screen.UNSAFE_queryByType('BannerAd' as never)).toBeNull();
    } finally {
      mockIsChatOpen = false;
    }
  });
});
