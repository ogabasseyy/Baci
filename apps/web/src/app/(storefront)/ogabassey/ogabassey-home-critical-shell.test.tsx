import { render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ACCESS_HERO_AVIF } from '@/components/storefront/ogabassey/redesign/access-hero-image';
import { OgabasseyHomeCriticalShell } from './ogabassey-home-critical-shell';

it('provides critical styles without a duplicate hidden H1, banner, or unvalidated product content', () => {
  const { container } = render(<OgabasseyHomeCriticalShell />);
  expect(
    document.querySelectorAll('style[data-href^="ogabassey-home-"]')
  ).toHaveLength(3);
  expect(container.querySelector('h1')).toBeNull();
  expect(
    container.querySelector('img, a, button, .ogabassey-home-lcp-panel')
  ).toBeNull();
});

it('advertises the illustrated hero in the first flush without a visible banner', () => {
  const html = renderToStaticMarkup(
    <html lang="en">
      <head>
        <title>Ogabassey</title>
      </head>
      <body>
        <OgabasseyHomeCriticalShell />
      </body>
    </html>
  );
  const { head } = new DOMParser().parseFromString(html, 'text/html');
  const preload = head.querySelector(
    'link[rel="preload"][as="image"][type="image/avif"]'
  );
  expect(preload?.getAttribute('fetchpriority')).toBe('high');
  expect(preload?.getAttribute('href')).toBe(ACCESS_HERO_AVIF);
  // Public files revalidate on each visit. Use a build asset for this preload.
  expect(ACCESS_HERO_AVIF).toMatch(/mobile-hero-devices[^/]*\.avif$/);
  expect(ACCESS_HERO_AVIF).not.toBe('/ogabassey/mobile-hero-devices.avif');
});
