import { describe, expect, it } from 'vitest';
import {
  classifyDispatchWaterfall,
  doesManifestClaimPath,
} from './route-waterfall';

describe('classifyDispatchWaterfall (9-row edge waterfall)', () => {
  const cw = (
    method: string,
    pathname: string,
    hostKind: 'isolated' | 'preview' | 'custom-domain',
    claimedRoutes: readonly string[] = []
  ) => classifyDispatchWaterfall({ method, pathname, hostKind, claimedRoutes });

  it('classifies Rows 1..9 accurately for production custom-domain and isolated hosts', () => {
    // Row 1: SW tombstone
    expect(cw('GET', '/sw.js', 'custom-domain')).toEqual({
      row: 1,
      action: 'sw-tombstone',
    });
    expect(cw('POST', '/service-worker.js', 'isolated')).toMatchObject({
      row: 9,
      action: 'terminal',
      status: 405,
    });

    // Row 2 & governed catalog bridge: R2 static assets, declared CSS assets, and /_baci/catalog
    expect(cw('GET', '/_baci/assets/client.js', 'isolated')).toEqual({
      row: 2,
      action: 'r2-asset',
      assetSubpath: 'client.js',
    });
    expect(cw('OPTIONS', '/_baci/catalog', 'custom-domain')).toEqual({
      row: 8,
      action: 'user-worker',
    });
    expect(
      cw(
        'GET',
        `/published/orbit-gadgets/${'a'.repeat(64)}/assets/hero-banner`,
        'custom-domain'
      )
    ).toEqual({
      row: 2,
      action: 'r2-asset',
      assetSubpath: `${'a'.repeat(64)}/declared/hero-banner`,
      expectedSlug: 'orbit-gadgets',
    });

    // Row 3: .well-known, feeds, sitemaps, icons, and root /opengraph-image override
    expect(cw('GET', '/icon.png', 'custom-domain')).toEqual({
      row: 3,
      action: 'proxy-origin',
    });
    expect(cw('GET', '/sitemap', 'custom-domain')).toEqual({
      row: 3,
      action: 'proxy-origin',
    });
    expect(
      cw('GET', '/iconic-phone', 'custom-domain', ['/iconic-phone'])
    ).toEqual({
      row: 8,
      action: 'user-worker',
    });
    expect(
      cw('GET', '/.well-known/apple-app-site-association', 'custom-domain')
    ).toEqual({ row: 3, action: 'proxy-origin' });
    expect(cw('GET', '/opengraph-image', 'custom-domain')).toEqual({
      row: 3,
      action: 'proxy-origin',
    });
    expect(
      cw('GET', '/opengraph-image', 'custom-domain', ['/opengraph-image'])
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
      '/santa-savings',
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
    expect(cw('POST', '/api/forms/submit', 'custom-domain')).toEqual({
      row: 6,
      action: 'proxy-origin',
    });
    expect(cw('DELETE', '/api/newsletter/subscribe', 'custom-domain')).toEqual({
      row: 6,
      action: 'proxy-origin',
    });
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

    // Row 7: Blog, legal, Next.js static fallback assets, and authority hubs
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/_next/static/chunks/main-app.js',
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toEqual({ row: 7, action: 'proxy-origin' });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/_next/image',
        hostKind: 'isolated',
        claimedRoutes: [],
      })
    ).toEqual({ row: 7, action: 'proxy-origin' });
    expect(
      classifyDispatchWaterfall({
        method: 'POST',
        pathname: '/_next/static/chunks/main-app.js',
        hostKind: 'custom-domain',
        claimedRoutes: [],
      })
    ).toMatchObject({ row: 9, action: 'terminal', status: 405 });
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
    expect(cw('GET', '/about', 'custom-domain', ['/about'])).toEqual({
      row: 7,
      action: 'user-worker',
    });
    expect(cw('GET', '/pages/about', 'custom-domain')).toEqual({
      row: 7,
      action: 'proxy-origin',
    });
    expect(
      cw('GET', '/pages/about', 'custom-domain', ['/pages/about'])
    ).toEqual({
      row: 7,
      action: 'user-worker',
    });

    // Nested blog machine routes, *.md mirrors, and query-dependent listings stay on origin even when claimed
    expect(
      cw('GET', '/blog/news-sitemap.xml', 'custom-domain', ['/blog/:postSlug'])
    ).toEqual({ row: 3, action: 'proxy-origin' });
    expect(cw('GET', '/about.md', 'custom-domain', ['/about'])).toEqual({
      row: 3,
      action: 'proxy-origin',
    });
    expect(
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/products',
        hostKind: 'custom-domain',
        claimedRoutes: ['/products'],
        searchParams: new URLSearchParams('minPrice=100&maxPrice=200'),
      })
    ).toEqual({ row: 7, action: 'proxy-origin' });
    expect(
      classifyDispatchWaterfall({
        method: 'POST',
        pathname: '/repair',
        hostKind: 'custom-domain',
        claimedRoutes: [],
        hasNextActionHeader: true,
      })
    ).toEqual({ row: 7, action: 'proxy-origin' });

    // Row 8 & Row 9: Manifest-claimed storefront routes vs unclaimed 1-/2-segment or deep routes
    expect(
      cw('GET', '/phones/iphone-17-pro', 'isolated', ['/:category/:slug'])
    ).toEqual({ row: 8, action: 'user-worker' });
    expect(
      cw('POST', '/phones/iphone-17-pro', 'isolated', ['/:category/:slug'])
    ).toMatchObject({ row: 9, action: 'terminal', status: 405 });
    for (const hostKind of ['isolated', 'preview', 'custom-domain'] as const) {
      expect(cw('GET', '/admin', hostKind, ['/'])).toEqual({
        row: 9,
        action: 'terminal',
        status: 404,
      });
      expect(cw('GET', '/login', hostKind, ['/'])).toEqual({
        row: 9,
        action: 'terminal',
        status: 404,
      });
      expect(cw('GET', '/phones/iphone-17-pro', hostKind, ['/'])).toEqual({
        row: 9,
        action: 'terminal',
        status: 404,
      });
    }
    expect(
      cw('GET', '/unknown/deep/three/segments', 'isolated', ['/'])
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
      classifyDispatchWaterfall({
        method: 'GET',
        pathname: '/_next/static/chunks/main-app.js',
        hostKind: 'preview',
        claimedRoutes: [],
      })
    ).toEqual({ row: 9, action: 'terminal', status: 404 });
    expect(
      doesManifestClaimPath('/products/orbit-pro', ['/products/:slug'])
    ).toBe(true);

    // Preview hosts serve SW tombstone on /sw.js and /service-worker.js instead of forwarding to User Worker
    expect(cw('GET', '/sw.js', 'preview')).toEqual({
      row: 1,
      action: 'sw-tombstone',
    });
    expect(cw('GET', '/%73w.js', 'preview')).toEqual({
      row: 1,
      action: 'sw-tombstone',
    });

    // Percent-encoded reserved segments cannot evade Row 4/Row 6/Row 1 waterfall checks, and encoded slashes/dot-segments fail closed with 404
    expect(cw('GET', '/%63heckout', 'isolated')).toEqual({
      row: 4,
      action: 'redirect-platform',
      targetPath: '/checkout',
    });
    expect(cw('GET', '/%61ccount/orders', 'custom-domain')).toEqual({
      row: 4,
      action: 'redirect-platform',
      targetPath: '/account/orders',
    });
    expect(cw('POST', '/%61pi/forms/submit', 'isolated')).toEqual({
      row: 6,
      action: 'proxy-origin',
    });
    expect(cw('GET', '/api/storefront/products', 'custom-domain')).toEqual({
      row: 6,
      action: 'proxy-origin',
    });
    expect(
      cw('POST', '/api/storefront/products', 'custom-domain')
    ).toMatchObject({
      row: 9,
      action: 'terminal',
      status: 405,
    });
    expect(cw('GET', '/%61pi/secret', 'isolated')).toEqual({
      row: 9,
      action: 'terminal',
      status: 404,
    });
    expect(cw('GET', '/checkout%2fpayment', 'isolated')).toEqual({
      row: 9,
      action: 'terminal',
      status: 404,
    });
    expect(cw('GET', '/products/%2e%2e/checkout', 'isolated')).toEqual({
      row: 9,
      action: 'terminal',
      status: 404,
    });
    expect(cw('GET', '/%E0%A4%A', 'isolated')).toEqual({
      row: 9,
      action: 'terminal',
      status: 404,
    });
  });
});
