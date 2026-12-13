'use client';

import { useEffect } from 'react';
import { OGABASSEY_URL } from '@/config/ogabassey';
import { isBlogSmartphoneProductPath } from '@/lib/posthog/is-blog-smartphone-product-path';
import { capturePublicBlogInteraction } from '@/lib/posthog/public-blog-pageview';

export function BlogProductClickTracker() {
  useEffect(() => {
    function track(event: MouseEvent) {
      if (!(event.target instanceof Element)) return;
      if (event.type === 'auxclick' && event.button !== 1) return;
      const anchor = event.target.closest<HTMLAnchorElement>('article a[href]');
      if (!anchor || location.origin !== OGABASSEY_URL) return;
      if (!/^\/blog\/[a-z0-9-]+\/?$/.test(location.pathname)) return;
      if (
        anchor.origin !== OGABASSEY_URL ||
        !isBlogSmartphoneProductPath(anchor.pathname)
      )
        return;
      try {
        capturePublicBlogInteraction(
          'blog_smartphone_click',
          undefined,
          location.origin + location.pathname,
          anchor.pathname
        );
      } catch {
        // A failed analytics request must never interrupt navigation.
      }
    }
    // Capture link intent before Next.js takes over client-side navigation.
    document.addEventListener('click', track, true);
    document.addEventListener('auxclick', track, true);
    return () => {
      document.removeEventListener('click', track, true);
      document.removeEventListener('auxclick', track, true);
    };
  }, []);
  return null;
}
