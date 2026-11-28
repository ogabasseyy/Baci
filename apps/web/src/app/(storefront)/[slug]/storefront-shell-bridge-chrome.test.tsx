import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockPrefetchDNS = vi.fn();
const mockPreconnect = vi.fn();
const mockGetStorefrontChatwootWidgetConfig = vi.fn();
const mockGetExperienceStorefrontRuntime = vi.fn();
const mockLoadPublishedExperience = vi.fn();
const mockChromeRuntime = vi.fn(({ section }: { section: string }) => (
  <div data-testid={`chrome-${section}`} />
));

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>();
  return {
    ...actual,
    prefetchDNS: (...args: unknown[]) => mockPrefetchDNS(...args),
    preconnect: (...args: unknown[]) => mockPreconnect(...args),
  };
});
vi.mock('@/components/analytics/analytics-merchant-settings', () => ({
  buildMerchantAnalyticsSettings: () => ({
    facebook_pixel_id: 'fb-1',
    twitter_pixel_id: 'tw-1',
    twitter_event_ids: { purchase: 'p-1' },
    tiktok_pixel_id: 'tt-1',
    snapchat_pixel_id: 'sc-1',
  }),
}));
vi.mock('@/components/analytics/chatgpt-pixel', () => ({
  ChatgptPixel: () => <div data-testid="chatgpt-pixel" />,
}));
vi.mock('@/components/analytics/deferred-google-store-widget', () => ({
  DeferredGoogleStoreWidget: ({ enabled }: { enabled: boolean }) => (
    <div data-enabled={String(enabled)} data-testid="google-store-widget" />
  ),
}));
vi.mock('@/components/analytics/facebook-pixel', () => ({
  FacebookPixel: () => <div data-testid="facebook-pixel" />,
}));
vi.mock('@/components/analytics/snapchat-pixel', () => ({
  SnapchatPixel: () => <div data-testid="snapchat-pixel" />,
}));
vi.mock('@/components/analytics/tiktok-pixel', () => ({
  TikTokPixel: () => <div data-testid="tiktok-pixel" />,
}));
vi.mock('@/components/analytics/twitter-pixel', () => ({
  TwitterPixel: () => <div data-testid="twitter-pixel" />,
}));
vi.mock('@/components/storefront/cookie-consent', () => ({
  CookieConsent: () => <div data-testid="cookie-consent" />,
}));
vi.mock('@/components/storefront/deferred-page-view-tracker', () => ({
  DeferredPageViewTracker: () => <div data-testid="page-view-tracker" />,
}));
vi.mock('@/components/storefront/ogabassey/storefront-chrome-runtime', () => ({
  StorefrontChromeRuntime: (props: { section: string }) =>
    mockChromeRuntime(props),
}));
vi.mock(
  '@/components/storefront/ogabassey/storefront-header-critical-style',
  () => ({
    OgabasseyHeaderCriticalStyle: () => <style data-testid="header-style" />,
  })
);
vi.mock('@/components/storefront/ogabassey/storefront-layout-utils', () => ({
  getOgabasseyBasePath: (slug?: string, mode?: string) =>
    mode === 'domain' ? '' : `/${slug ?? ''}`,
  shouldEnableOgabasseyGoogleStoreWidget: () => true,
}));
vi.mock('@/components/storefront/ogabassey/storefront-loading-ui', () => ({
  ShellChromeLoading: () => <div data-testid="chrome-loading" />,
}));
vi.mock(
  '@/components/storefront/ogabassey/storefront-speculation-rules',
  () => ({
    StorefrontSpeculationRules: ({ basePath }: { basePath: string }) => (
      <div data-base-path={basePath} data-testid="speculation-rules" />
    ),
  })
);
vi.mock('@/components/storefront/webmcp-storefront-tools', () => ({
  WebMcpStorefrontTools: () => <div data-testid="webmcp-tools" />,
}));
vi.mock('@/lib/chatwoot/storefront-widget-config', () => ({
  getStorefrontChatwootWidgetConfig: (...args: unknown[]) =>
    mockGetStorefrontChatwootWidgetConfig(...args),
}));
vi.mock('@/lib/experience/storefront-runtime', () => ({
  getExperienceStorefrontRuntime: () => mockGetExperienceStorefrontRuntime(),
}));
vi.mock('@/lib/experience/published-manifest', () => ({
  loadPublishedExperience: (...args: unknown[]) =>
    mockLoadPublishedExperience(...args),
}));
vi.mock('./storefront-native-chrome-slot', () => ({
  StorefrontNativeChromeSlot: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

import {
  resolveBridgeChatwootConfig,
  resolveBridgeExperienceState,
  StorefrontBridgeHeadEffects,
  StorefrontOgabasseyHeaderBridge,
} from './storefront-shell-bridge-chrome';

const ogabasseyMerchant = {
  id: 'merchant-1',
  user_id: '',
  business_name: 'Acme Store',
  business_type: 'electronics',
  slug: 'acme',
  template_id: 'ogabassey',
  is_published: true,
};

describe('storefront-shell-bridge-chrome', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('resolves experience state across disabled, ready, missing, and error states', async () => {
    mockGetExperienceStorefrontRuntime.mockReturnValue(null);
    expect(await resolveBridgeExperienceState(ogabasseyMerchant)).toEqual({
      status: 'none',
    });

    mockGetExperienceStorefrontRuntime.mockReturnValue({});
    mockLoadPublishedExperience.mockResolvedValue({
      routes: [{ path: '/', view: 'home' }],
    });
    expect(await resolveBridgeExperienceState(ogabasseyMerchant)).toEqual({
      status: 'ready',
      routes: [{ path: '/', view: 'home' }],
    });

    mockLoadPublishedExperience.mockResolvedValue(null);
    expect(await resolveBridgeExperienceState(ogabasseyMerchant)).toEqual({
      status: 'none',
    });

    mockLoadPublishedExperience.mockRejectedValue(new Error('network'));
    expect(await resolveBridgeExperienceState(ogabasseyMerchant)).toEqual({
      status: 'unavailable',
    });
  });

  it('resolves chatwoot config only when widget config and slug both exist', () => {
    mockGetStorefrontChatwootWidgetConfig.mockReturnValue({
      websiteToken: 'tok',
    });
    expect(resolveBridgeChatwootConfig(ogabasseyMerchant)).toEqual({
      websiteToken: 'tok',
      storeSlug: 'acme',
    });

    mockGetStorefrontChatwootWidgetConfig.mockReturnValue(null);
    expect(resolveBridgeChatwootConfig(ogabasseyMerchant)).toBeNull();
  });

  it('renders analytics, CDN hints, and native OgaBassey footer chrome only for ogabassey templates', () => {
    const { rerender } = render(
      <StorefrontBridgeHeadEffects
        shellSnapshot={{
          merchant: ogabasseyMerchant,
          routingMode: 'path',
          basePath: '/acme',
          chatgptPixelId: 'gpt-1',
          navigationCategories: [],
        }}
      />
    );

    expect(mockPrefetchDNS).toHaveBeenCalledTimes(1);
    expect(mockPreconnect).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('chatgpt-pixel')).toBeInTheDocument();
    expect(screen.getByTestId('facebook-pixel')).toBeInTheDocument();
    expect(screen.getByTestId('chrome-footer')).toBeInTheDocument();
    expect(screen.getByTestId('chrome-overlay')).toBeInTheDocument();

    rerender(
      <StorefrontBridgeHeadEffects
        shellSnapshot={{
          merchant: { ...ogabasseyMerchant, template_id: 'modern' },
          routingMode: 'path',
          basePath: '/acme',
          navigationCategories: [],
        }}
      />
    );

    expect(screen.queryByTestId('chrome-footer')).not.toBeInTheDocument();
    expect(screen.queryByTestId('chrome-overlay')).not.toBeInTheDocument();
  });

  it('renders StorefrontOgabasseyHeaderBridge only when template_id is ogabassey', () => {
    const { container, rerender } = render(
      <StorefrontOgabasseyHeaderBridge
        merchant={{ ...ogabasseyMerchant, template_id: 'modern' }}
        routingMode="path"
      />
    );
    expect(container).toBeEmptyDOMElement();

    rerender(
      <StorefrontOgabasseyHeaderBridge
        merchant={ogabasseyMerchant}
        routingMode="domain"
      />
    );
    expect(screen.getByTestId('header-style')).toBeInTheDocument();
    expect(screen.getByTestId('chrome-header')).toBeInTheDocument();
  });
});
