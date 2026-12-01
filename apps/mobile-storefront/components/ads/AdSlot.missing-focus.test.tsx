import { describe, expect, it, jest } from '@jest/globals';
import { render } from '@testing-library/react-native';
import { AdSlot } from './AdSlot';

jest.mock('@/hooks/use-mobile-ads-readiness', () => ({
  useMobileAdsReadiness: () => ({
    canRequestAds: true,
    initialized: true,
  }),
}));

jest.mock('react-native-google-mobile-ads', () => ({
  BannerAd: 'BannerAd',
  BannerAdSize: {
    ANCHORED_ADAPTIVE_BANNER: 'anchored-adaptive-banner',
    INLINE_ADAPTIVE_BANNER: 'inline-adaptive-banner',
  },
}));

jest.mock('@/stores/drawer-store', () => ({
  useDrawerStore: (
    selector: (state: { isOpen: boolean; isCovering: boolean }) => boolean
  ) => selector({ isOpen: false, isCovering: false }),
}));

jest.mock('@/stores/ui-store', () => ({
  useUIStore: (selector: (state: { isChatOpen: boolean }) => boolean) =>
    selector({ isChatOpen: false }),
}));

jest.mock('expo-router', () => ({}));

describe('AdSlot without expo-router useIsFocused export', () => {
  it('fails closed and renders nothing when useIsFocused is unavailable', () => {
    const previous = process.env.EXPO_PUBLIC_MOBILE_ADS_ENABLED;
    process.env.EXPO_PUBLIC_MOBILE_ADS_ENABLED = 'true';
    try {
      const { toJSON } = render(<AdSlot placement="FOOTER_ANCHOR" />);
      expect(toJSON()).toBeNull();
    } finally {
      if (previous === undefined) {
        delete process.env.EXPO_PUBLIC_MOBILE_ADS_ENABLED;
      } else {
        process.env.EXPO_PUBLIC_MOBILE_ADS_ENABLED = previous;
      }
    }
  });
});
