import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockPrefetchDNS = vi.fn();
const mockPreconnect = vi.fn();
const mockChromeRuntime = vi.fn(
  ({
    navigationCategories,
    section,
  }: {
    navigationCategories?: ReadonlyArray<{ name: string; slug: string }>;
    section: string;
  }) => (
    <div
      data-category-count={
        navigationCategories ? String(navigationCategories.length) : undefined
      }
      data-testid={`chrome-${section}`}
    />
  )
);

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
    google_analytics_id: 'G-ACME123',
    facebook_pixel_id: 'fb-1',
    twitter_pixel_id: 'tw-1',
    twitter_event_ids: { purchase: 'p-1' },
    tiktok_pixel_id: 'tt-1',
    snapchat_pixel_id: 'sc-1',
  }),
}));
vi.mock('@/components/analytics/google-analytics', () => ({
  GoogleAnalytics: ({ measurementId }: { measurementId: string }) => (
    <div data-testid="google-analytics">{measurementId}</div>
  ),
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
vi.mock('./storefront-native-chrome-slot', () => ({
  StorefrontNativeChromeSlot: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

import { StorefrontBridgeHeadEffects } from './storefront-bridge-head-effects';

const ogabasseyMerchant = {
  id: 'merchant-1',
  user_id: '',
  business_name: 'Acme Store',
  business_type: 'electronics',
  slug: 'acme',
  template_id: 'ogabassey',
  is_published: true,
};

describe('StorefrontBridgeHeadEffects', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders analytics pixels, CDN DNS hints, and deferred OgaBassey footer/overlay chrome only for ogabassey templates', async () => {
    const { rerender } = render(
      <StorefrontBridgeHeadEffects
        shellSnapshot={{
          merchant: ogabasseyMerchant,
          routingMode: 'path',
          basePath: '/acme',
          chatgptPixelId: 'gpt-1',
          navigationCategories: [
            { name: 'Smartphones', slug: 'smartphones' },
            { name: 'Laptops', slug: 'laptops' },
          ],
        }}
      />
    );

    expect(mockPrefetchDNS).toHaveBeenCalledTimes(1);
    expect(mockPreconnect).not.toHaveBeenCalled();
    // Analytics must suspend independently of the tenant and visual shell.
    expect(screen.getByTestId('chrome-footer')).toHaveAttribute(
      'data-category-count',
      '2'
    );
    expect(screen.queryByTestId('google-analytics')).toBeNull();
    expect(await screen.findByTestId('google-analytics')).toHaveTextContent(
      'G-ACME123'
    );
    expect(await screen.findByTestId('chatgpt-pixel')).toBeInTheDocument();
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
});
