import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AdSlot } from './AdSlot';

jest.mock('@/hooks/use-mobile-ads-readiness', () => ({
  useMobileAdsReadiness: jest.fn(() => ({
    canRequestAds: true,
    initialized: true,
  })),
}));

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

jest.mock('@/stores/drawer-store', () => ({
  useDrawerStore: (
    selector: (state: { isOpen: boolean; isCovering: boolean }) => boolean
  ) => selector({ isOpen: false, isCovering: false }),
}));

jest.mock('expo-router', () => ({
  useIsFocused: () => true,
}));

jest.mock('@/stores/ui-store', () => ({
  useUIStore: (selector: (state: { isChatOpen: boolean }) => boolean) =>
    selector({ isChatOpen: false }),
}));

const ORIGINAL_ENV = process.env.EXPO_PUBLIC_MOBILE_ADS_ENABLED;

function setAdsEnabled(value: string | undefined) {
  if (value === undefined) {
    delete process.env.EXPO_PUBLIC_MOBILE_ADS_ENABLED;
  } else {
    process.env.EXPO_PUBLIC_MOBILE_ADS_ENABLED = value;
  }
}

describe('AdSlot impression refresh resilience', () => {
  afterEach(() => {
    setAdsEnabled(ORIGINAL_ENV);
  });

  it('keeps an already-impressed banner mounted and tags refresh failures with afterImpression', () => {
    const { trackEvent } = jest.requireMock('@/services/analytics-core') as {
      trackEvent: jest.Mock;
    };
    trackEvent.mockClear();
    setAdsEnabled('true');
    render(<AdSlot placement="PRODUCT_GRID_MPU" />);

    fireEvent(screen.getByTestId('ad-slot-product-grid-mpu'), 'layout', {
      nativeEvent: { layout: { width: 320 } },
    });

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
  });
});
