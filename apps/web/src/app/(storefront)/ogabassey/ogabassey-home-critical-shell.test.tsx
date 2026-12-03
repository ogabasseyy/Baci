import { render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { OgabasseyHomeCriticalShell } from './ogabassey-home-critical-shell';

it('provides critical styles without a duplicate banner or unvalidated product content', () => {
  const { container } = render(<OgabasseyHomeCriticalShell />);
  expect(
    document.querySelectorAll('style[data-href^="ogabassey-home-"]')
  ).toHaveLength(3);
  expect(container.querySelector('h1')).toHaveClass('sr-only');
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
  const head = html.slice(0, html.indexOf('</head>'));
  expect(head).toMatch(
    /<link(?=[^>]*rel="preload")(?=[^>]*as="image")(?=[^>]*type="image\/avif")(?=[^>]*href="\/ogabassey\/mobile-hero-devices.avif")(?=[^>]*fetchPriority="high")[^>]*>/
  );
});
