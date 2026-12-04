import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AnalyticsPixelProvider } from '@/components/analytics/analytics-pixel-provider';
import type { StorefrontShellSnapshot } from '@/hooks/merchant/types';
import { StorefrontShellFrame } from './storefront-shell-frame';

vi.mock('@/components/analytics/twitter-pixel', () => ({
  TwitterPixel: ({
    pixelId,
    eventIds,
  }: {
    pixelId: string;
    eventIds?: Record<string, string | undefined>;
  }) => (
    <span data-testid="x-pixel" data-events={JSON.stringify(eventIds)}>
      {pixelId}
    </span>
  ),
}));

vi.mock('@/components/analytics/chatgpt-pixel', () => ({
  ChatgptPixel: ({ pixelId }: { pixelId: string }) => (
    <span data-testid="chatgpt-pixel">{pixelId}</span>
  ),
}));

vi.mock('@/components/analytics/facebook-pixel', () => ({
  FacebookPixel: ({ pixelId }: { pixelId: string }) => (
    <span data-testid="facebook-pixel">{pixelId}</span>
  ),
}));

vi.mock('@/components/analytics/google-analytics', () => ({
  GoogleAnalytics: ({ measurementId }: { measurementId: string }) => (
    <span data-testid="google-analytics">{measurementId}</span>
  ),
}));

vi.mock('@/components/analytics/tiktok-pixel', () => ({
  TikTokPixel: ({ pixelId }: { pixelId: string }) => (
    <span data-testid="tiktok-pixel">{pixelId}</span>
  ),
}));

vi.mock('@/components/analytics/snapchat-pixel', () => ({
  SnapchatPixel: ({ pixelId }: { pixelId: string }) => (
    <span data-testid="snapchat-pixel">{pixelId}</span>
  ),
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  usePathname: () => '/blog/best-phones',
}));

vi.mock('@/hooks/merchant/storefront-merchant-provider', () => ({
  StorefrontMerchantProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock('@/hooks/cart/storefront-cart-provider', () => ({
  StorefrontCartProvider: vi.fn(({ children }: { children: ReactNode }) => (
    <>{children}</>
  )),
}));

vi.mock('@/components/storefront/webmcp-storefront-tools', () => ({
  WebMcpStorefrontTools: () => null,
}));

vi.mock('@/components/storefront/deferred-page-view-tracker', () => ({
  DeferredPageViewTracker: () => null,
}));

vi.mock('./storefront-layout-renderer', () => ({
  StorefrontLayoutRenderer: ({ children }: { children: ReactNode }) => (
    <div data-testid="layout-renderer">{children}</div>
  ),
}));

const shellSnapshot = {
  merchant: {
    id: 'merchant-1',
    user_id: 'user-1',
    business_name: 'Ogabassey',
    business_type: 'electronics',
    slug: 'ogabassey',
  },
  routingMode: 'domain',
  basePath: '',
  navigationCategories: [],
} satisfies StorefrontShellSnapshot;

describe('StorefrontShellFrame Google Analytics & pixel deduplication', () => {
  it('mounts merchant GA4 in the persistent shell on direct blog and product landings', () => {
    render(
      <StorefrontShellFrame
        preloadHeroLcpImages={false}
        shellSnapshot={{
          ...shellSnapshot,
          merchant: {
            ...shellSnapshot.merchant,
            growth_integrations_enabled: true,
            feature_settings: {
              google_analytics_id: 'G-BLOG12345',
            },
          },
        }}
      >
        <main>Direct blog article</main>
      </StorefrontShellFrame>
    );

    expect(screen.getByTestId('google-analytics')).toHaveTextContent(
      'G-BLOG12345'
    );
  });

  it('deduplicates GoogleAnalytics and advertising pixels when child routes also render AnalyticsPixelProvider', async () => {
    const settings = {
      google_analytics_id: 'G-SHELL1234',
      facebook_pixel_id: 'facebook-one',
      chatgpt_pixel_id: 'chatgpt-one',
      tiktok_pixel_id: 'TIKTOKONE',
      snapchat_pixel_id: '11111111-1111-4111-8111-111111111111',
      twitter_pixel_id: 'abc',
      twitter_event_ids: {
        viewContent: 'tw-abc-view',
        purchase: 'tw-abc-purchase',
      },
    };
    const snapshot = {
      ...shellSnapshot,
      chatgptPixelId: 'chatgpt-one',
      merchant: {
        ...shellSnapshot.merchant,
        growth_integrations_enabled: true,
        feature_settings: settings,
      },
    } as unknown as StorefrontShellSnapshot;

    render(
      <StorefrontShellFrame
        preloadHeroLcpImages={false}
        shellSnapshot={snapshot}
      >
        <AnalyticsPixelProvider merchant={settings} />
        <main>Storefront homepage</main>
      </StorefrontShellFrame>
    );

    await screen.findByTestId('facebook-pixel');
    for (const id of [
      'google-analytics',
      'facebook-pixel',
      'chatgpt-pixel',
      'tiktok-pixel',
      'snapchat-pixel',
      'x-pixel',
    ]) {
      expect(screen.getAllByTestId(id)).toHaveLength(1);
    }
  });
});
