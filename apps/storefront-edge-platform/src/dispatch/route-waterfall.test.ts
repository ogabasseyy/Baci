import { describe, expect, it } from 'vitest';
import {
  classifyDispatchWaterfall,
  doesManifestClaimPath,
} from './route-waterfall';

describe('classifyDispatchWaterfall (9-row edge waterfall)', () => {
  it('classifies Rows 1..9 accurately for production custom-domain and isolated hosts', () => {
    // Row 1: SW tombstone
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/sw.js',
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toEqual({ row: 1, action: 'sw-tombstone' });
    expect(
      classifyDispatchWaterfall({
        method: 'POST',
        pathname: '/service-worker.js',
        hostKind: 'isolated',
        claimedRoutes: [],
      })
    ).toMatchObject({ row: 9, action: 'terminal', status: 405 });

    // Row 2 & governed catalog bridge: R2 static assets, declared CSS assets, and /_baci/catalog
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/_baci/assets/client.js',
        hostKind: 'isolated',
        claimedRoutes: [],
      })
    ).toEqual({ row: 2, action: 'r2-asset', assetSubpath: 'client.js' });
    expect(
      classifyDispatchWaterfall({
        method: 'OPTIONS',
        pathname: '/_baci/catalog',
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toEqual({ row: 8, action: 'user-worker' });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: `/published/orbit-gadgets/${'a'.repeat(64)}/assets/hero-banner`,
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toEqual({
      row: 2,
      action: 'r2-asset',
      assetSubpath: `${'a'.repeat(64)}/declared/hero-banner`,
      expectedSlug: 'orbit-gadgets',
    });

    // Row 3: .well-known, feeds, sitemaps, icons, and root /opengraph-image override
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/icon.png',
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toEqual({ row: 3, action: 'proxy-origin' });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/sitemap',
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toEqual({ row: 3, action: 'proxy-origin' });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/iconic-phone',
        hostKind: 'custom-domain',
        claimedRoutes: ['/iconic-phone'],
      })
    ).toEqual({ row: 8, action: 'user-worker' });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/.well-known/apple-app-site-association',
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toEqual({ row: 3, action: 'proxy-origin' });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/opengraph-image',
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toEqual({ row: 3, action: 'proxy-origin' });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/opengraph-image',
        hostKind: 'custom-domain',
        claimedRoutes: ['/opengraph-image'],
      })
    ).toEqual({ row: 3, action: 'user-worker' });

    // Row 4: Commerce, account, repair, swap, quiz -> 307 to <slug>.usebaci.com
    for (const path of [
      '/checkout',
      '/checkout/payment',
      '/order-success/123',
      '/track-order',
      '/wallet',
      '/account/orders',
      '/quiz/live',
      '/repair',
      '/swap',
    ]) {
      expect(
        classifyDispatchWaterfall({
          method: 'GET',
          pathname: path,
          hostKind: 'custom-domain',
          claimedRoutes: ['/checkout'],
        })
      ).toEqual({ row: 4, action: 'redirect-platform', targetPath: path });
    }

    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '//checkout/payment/',
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toEqual({
      row: 4,
      action: 'redirect-platform',
      targetPath: '/checkout/payment',
    });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/cart',
        hostKind: 'isolated',
        claimedRoutes: [],
      })
    ).toEqual({ row: 5, action: 'redirect-platform', targetPath: '/cart' });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/cart',
        hostKind: 'isolated',
        claimedRoutes: ['/cart'],
      })
    ).toEqual({ row: 5, action: 'user-worker' });

    // Row 6: Public form/newsletter/events/social-proof endpoints
    expect(
      classifyDispatchWaterfall({
        method: 'POST',
        pathname: '/api/forms/submit',
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toEqual({ row: 6, action: 'proxy-origin' });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/api/storefront/social-proof',
        hostKind: 'isolated',
        claimedRoutes: [],
      })
    ).toEqual({ row: 6, action: 'proxy-origin' });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/api/forms/submit',
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toMatchObject({ row: 9, action: 'terminal', status: 405 });
    expect(
      classifyDispatchWaterfall({
        method: 'POST',
        pathname: '/api/admin/secret',
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toEqual({ row: 9, action: 'terminal', status: 404 });

    // Row 7: Blog, legal, and authority hubs
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/blog/iphone-17-review',
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toEqual({ row: 7, action: 'proxy-origin' });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/phones/best-under/500k',
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toEqual({ row: 7, action: 'proxy-origin' });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/about',
        hostKind: 'custom-domain',
        claimedRoutes: ['/about'],
      })
    ).toEqual({ row: 7, action: 'user-worker' });

    // Row 8 & Row 9: Storefront routes vs unknown deep routes
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/phones/iphone-17-pro',
        hostKind: 'isolated',
        claimedRoutes: [],
      })
    ).toEqual({ row: 8, action: 'user-worker' });
    expect(
      classifyDispatchWaterfall({
        method: 'POST',
        pathname: '/phones/iphone-17-pro',
        hostKind: 'isolated',
        claimedRoutes: [],
      })
    ).toMatchObject({ row: 9, action: 'terminal', status: 405 });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/unknown/deep/three/segments',
        hostKind: 'isolated',
        claimedRoutes: [],
      })
    ).toEqual({ row: 9, action: 'terminal', status: 404 });
  });

  it('restricts *.baci-preview.com hosts strictly to R2 assets, /__studio-frame, and User Worker routes', () => {
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/__studio-frame',
        hostKind: 'preview',
        claimedRoutes: [],
      })
    ).toEqual({ row: 8, action: 'user-worker' });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/checkout',
        hostKind: 'preview',
        claimedRoutes: [],
      })
    ).toEqual({ row: 9, action: 'terminal', status: 404 });
    expect(
      classifyDispatchWaterfall({
        method: 'POST',
        pathname: '/api/forms/submit',
        hostKind: 'preview',
        claimedRoutes: [],
      })
    ).toEqual({ row: 9, action: 'terminal', status: 404 });
    expect(
      doesManifestClaimPath('/products/orbit-pro', ['/products/:slug'])
    ).toBe(true);
  });
});
