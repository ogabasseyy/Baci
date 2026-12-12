// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest';
import { capturePublicBlogInteraction } from './public-blog-pageview';

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('attaches the public product path to a consented blog click only', () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null));
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0' });
  vi.stubGlobal('fetch', fetch);
  localStorage.setItem(
    'baci-cookie-consent',
    JSON.stringify({
      necessary: true,
      analytics: true,
      marketing: false,
      functional: false,
    })
  );
  function clickPhone() {
    capturePublicBlogInteraction(
      'blog_smartphone_click',
      { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'ph_public' },
      'https://ogabassey.com/blog/guide',
      '/smartphones/phone-one'
    );
  }

  clickPhone();
  const body = fetch.mock.calls[0]?.[1]?.body;
  expect(JSON.parse(String(body))).toMatchObject({
    event: 'blog_smartphone_click',
    properties: { product_path: '/smartphones/phone-one' },
  });
  localStorage.setItem('__ph_opt_in_out_ph_public', '0');
  clickPhone();
  expect(fetch).toHaveBeenCalledTimes(1);
});
