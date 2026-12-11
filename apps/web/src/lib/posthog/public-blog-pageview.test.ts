// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  capturePublicBlogInteraction,
  capturePublicBlogPageview,
  resetPublicBlogPageviewDedupe,
  resetPublicBlogPageviewDedupeForTests,
  resolvePublicBlogPageviewAttribution,
} from './public-blog-pageview';

function parseFetchBody(fetch: ReturnType<typeof vi.fn>, index = 0) {
  const init = fetch.mock.calls[index]?.[1] as RequestInit | undefined;
  return JSON.parse(String(init?.body));
}

function stubStorage(initialEntries: Record<string, string> = {}) {
  const fullConsent = JSON.stringify({
    necessary: true,
    analytics: true,
    marketing: false,
    functional: false,
  });
  const storage = new Map(
    Object.entries({
      'baci-cookie-consent': fullConsent,
      ...initialEntries,
    })
  );
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
    clear: () => storage.clear(),
  });
  return storage;
}

afterEach(() => {
  resetPublicBlogPageviewDedupeForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('capturePublicBlogPageview transport', () => {
  it('sends a tiny direct PostHog pageview beacon through the relay event endpoint', () => {
    const sendBeacon = vi.fn<typeof navigator.sendBeacon>(() => true);

    stubStorage();
    vi.stubGlobal('navigator', { sendBeacon, userAgent: 'Mozilla/5.0' });
    vi.stubGlobal('crypto', { randomUUID: () => 'visitor-1' });
    vi.stubGlobal('location', { origin: 'https://ogabassey.com' });

    capturePublicBlogPageview(
      {
        NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'ph_public',
        NEXT_PUBLIC_POSTHOG_PROXY_PATH: '/baci-relay',
      },
      'https://ogabassey.com/blog?page=2#posts'
    );

    expect(sendBeacon).toHaveBeenCalledOnce();
    const firstCall = sendBeacon.mock.calls[0] as Parameters<
      typeof navigator.sendBeacon
    >;
    expect(firstCall[0]).toBe('/baci-relay/i/v0/e/');
    expect(firstCall[1]).toBeInstanceOf(Blob);
    expect((firstCall[1] as Blob).type).toBe('application/json');
  });

  it('falls back to keepalive fetch with JSON content type and tenant context', () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Promise.resolve(new Response(null))
    );

    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0' });
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('location', { origin: 'https://usebaci.com' });
    stubStorage({
      ph_ph_public_posthog: JSON.stringify({ distinct_id: 'sdk-visitor-1' }),
    });

    capturePublicBlogPageview(
      {
        NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'ph_public',
        NEXT_PUBLIC_ROOT_DOMAIN: 'usebaci.com',
      },
      'https://usebaci.com/ogabassey/blog/post?email=buyer@example.com'
    );

    expect(fetch).toHaveBeenCalledWith('/baci-relay/i/v0/e/', {
      body: expect.stringContaining('public_blog_lightweight'),
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      method: 'POST',
    });
    expect(parseFetchBody(fetch)).toMatchObject({
      api_key: 'ph_public',
      event: '$pageview',
      distinct_id: 'sdk-visitor-1',
      properties: {
        $current_url: 'https://usebaci.com/ogabassey/blog/post',
        $host: 'usebaci.com',
        $pathname: '/ogabassey/blog/post',
        $process_person_profile: false,
        app_surface: 'web',
        capture_mode: 'public_blog_lightweight',
        distinct_id: 'sdk-visitor-1',
        merchant_slug: 'ogabassey',
        token: 'ph_public',
      },
    });
  });

  it('falls back to keepalive fetch when sendBeacon rejects or declines the payload', () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Promise.resolve(new Response(null))
    );
    const env = { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'ph_public' };

    stubStorage({
      ph_ph_public_posthog: JSON.stringify({ distinct_id: 'sdk-visitor-1' }),
    });
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('location', { origin: 'https://ogabassey.com' });
    vi.stubGlobal('navigator', {
      sendBeacon: vi.fn<typeof navigator.sendBeacon>(() => {
        throw new DOMException('Beacon payload type rejected');
      }),
      userAgent: 'Mozilla/5.0',
    });

    capturePublicBlogPageview(env, 'https://ogabassey.com/blog');

    vi.stubGlobal('navigator', {
      sendBeacon: vi.fn<typeof navigator.sendBeacon>(() => false),
      userAgent: 'Mozilla/5.0',
    });
    capturePublicBlogPageview(env, 'https://ogabassey.com/blog/post');

    expect(fetch).toHaveBeenCalledTimes(2);
    for (const call of fetch.mock.calls) {
      expect(call).toEqual([
        '/baci-relay/i/v0/e/',
        expect.objectContaining({
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
          method: 'POST',
        }),
      ]);
    }
  });

  it('does nothing without a public project token or when called with defaults outside a browser URL', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    capturePublicBlogPageview({}, 'https://ogabassey.com/blog');
    capturePublicBlogPageview();

    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not send likely bot pageviews through the direct capture path', () => {
    stubStorage();
    const sendBeacon = vi.fn<typeof navigator.sendBeacon>(() => true);

    vi.stubGlobal('navigator', {
      sendBeacon,
      userAgent: 'Mozilla/5.0 Chrome-Lighthouse',
    });

    capturePublicBlogPageview(
      { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'ph_public' },
      'https://ogabassey.com/blog'
    );

    expect(sendBeacon).not.toHaveBeenCalled();
  });

  it('keeps query-only navigations observable while redacting query values', () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Promise.resolve(new Response(null))
    );
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0' });
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('location', { origin: 'https://ogabassey.com' });
    stubStorage();

    const env = { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'ph_public' };
    capturePublicBlogPageview(env, 'https://ogabassey.com/blog?page=1');
    capturePublicBlogPageview(env, 'https://ogabassey.com/blog?page=2');

    expect(fetch).toHaveBeenCalledTimes(2);
    expect([parseFetchBody(fetch, 0), parseFetchBody(fetch, 1)]).toEqual([
      expect.objectContaining({
        properties: expect.objectContaining({
          $current_url: 'https://ogabassey.com/blog',
        }),
      }),
      expect.objectContaining({
        properties: expect.objectContaining({
          $current_url: 'https://ogabassey.com/blog',
        }),
      }),
    ]);
  });

  it('deduplicates exact repeated blog pageviews until the route context resets', () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Promise.resolve(new Response(null))
    );
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0' });
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('location', { origin: 'https://ogabassey.com' });
    stubStorage();

    const env = { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'ph_public' };
    capturePublicBlogPageview(env, 'https://ogabassey.com/blog');
    capturePublicBlogPageview(env, 'https://ogabassey.com/blog');
    resetPublicBlogPageviewDedupe();
    capturePublicBlogPageview(env, 'https://ogabassey.com/blog');

    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('parses relative URLs with a safe non-browser base', () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Promise.resolve(new Response(null))
    );
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0' });
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('crypto', { randomUUID: () => 'relative-url-id' });
    vi.stubGlobal('location', undefined);
    stubStorage();

    capturePublicBlogPageview(
      { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'ph_public' },
      '/ogabassey/blog?query=redmi'
    );

    expect(parseFetchBody(fetch)).toMatchObject({
      properties: {
        $current_url: 'https://usebaci.com/ogabassey/blog',
        $host: 'usebaci.com',
        $pathname: '/ogabassey/blog',
      },
    });
  });

  it('handles missing or undefined document cookie without throwing', () => {
    stubStorage();
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null))
    );
    vi.stubGlobal('document', {
      cookie: undefined,
      referrer: '',
    });
    vi.stubGlobal('location', { origin: 'https://ogabassey.com' });

    expect(() =>
      capturePublicBlogPageview(
        { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'ph_public' },
        'https://ogabassey.com/blog'
      )
    ).not.toThrow();
  });
});

describe('resolvePublicBlogPageviewAttribution', () => {
  it('returns null when consent is declined, project token is missing, or bot UA is detected', () => {
    stubStorage({
      'baci-cookie-consent': JSON.stringify({
        necessary: true,
        analytics: false,
      }),
    });
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0' });
    vi.stubGlobal('location', { origin: 'https://ogabassey.com' });

    expect(
      resolvePublicBlogPageviewAttribution(
        { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'ph_public' },
        'https://ogabassey.com/blog'
      )
    ).toBeNull();

    stubStorage();
    expect(
      resolvePublicBlogPageviewAttribution({}, 'https://ogabassey.com/blog')
    ).toBeNull();

    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 Googlebot/2.1 (+http://www.google.com/bot.html)',
    });
    expect(
      resolvePublicBlogPageviewAttribution(
        { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'ph_public' },
        'https://ogabassey.com/blog'
      )
    ).toBeNull();
  });

  it('resolves attribution properties when analytics is allowed', () => {
    stubStorage();
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0' });
    vi.stubGlobal('location', { origin: 'https://ogabassey.com' });
    vi.stubGlobal('document', {
      referrer: 'https://www.google.com/search?q=phones',
    });

    const attribution = resolvePublicBlogPageviewAttribution(
      { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'ph_public' },
      'https://ogabassey.com/blog?utm_source=google&utm_medium=cpc'
    );

    expect(attribution).toMatchObject({
      $referrer: 'https://www.google.com',
      $referring_domain: 'www.google.com',
      utm_source: 'google',
      utm_medium: 'cpc',
    });
  });

  it('captures interactions when given a relative currentUrl without throwing', () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Promise.resolve(new Response(null))
    );
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0' });
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('location', undefined);
    stubStorage();

    capturePublicBlogInteraction(
      'tecno_camon_slim_order_here_clicked',
      { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'ph_public' },
      '/ogabassey/blog/tecno?utm_source=ig'
    );

    expect(parseFetchBody(fetch)).toMatchObject({
      event: 'tecno_camon_slim_order_here_clicked',
      properties: {
        $current_url: 'https://usebaci.com/ogabassey/blog/tecno',
        utm_source: 'ig',
      },
    });
  });
});

it('attaches the public product path to a consented blog click only', () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null));
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0' });
  vi.stubGlobal('fetch', fetch);
  stubStorage();
  const env = { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'ph_public' };
  capturePublicBlogInteraction(
    'blog_smartphone_click',
    env,
    'https://ogabassey.com/blog/guide',
    '/smartphones/phone-one'
  );
  expect(parseFetchBody(fetch).properties.product_path).toBe(
    '/smartphones/phone-one'
  );
  stubStorage({ __ph_opt_in_out_ph_public: '0' });
  capturePublicBlogInteraction(
    'blog_smartphone_click',
    env,
    'https://ogabassey.com/blog/guide',
    '/smartphones/phone-one'
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});
