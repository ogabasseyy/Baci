import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const cssPath = join(
  dirname(fileURLToPath(import.meta.url)),
  'storefront-core.css'
);
const storefrontCoreCss = readFileSync(cssPath, 'utf8');

/**
 * Returns the first concrete rule body for a selector in this stylesheet.
 * These assertions intentionally target the base navbar contract, not media
 * overrides, because the bug was caused by the base header row clipping the
 * lazily mounted autocomplete layer before desktop/mobile overrides apply.
 */
const cssRuleFor = (selector: string, css = storefrontCoreCss) => {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(
    new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`)
  );
  return match?.groups?.body ?? '';
};

describe('storefront-core OgaBassey navbar layering', () => {
  it('reserves streamed main content on every route without relying on scanned utilities', () => {
    expect(cssRuleFor('.ogabassey-storefront-main')).toContain(
      'min-height: calc(100svh - 132px)'
    );
    expect(storefrontCoreCss).toMatch(
      /@media\s*\(min-width:\s*768px\)\s*\{\s*\.ogabassey-storefront-main\s*\{\s*min-height:\s*100svh/
    );
  });
  it('reserves the ad frame width independently of its percentage-sized child', () => {
    const frame = cssRuleFor('.ogabassey-ad-slot-frame');
    expect(frame).toContain('width: var(--ad-slot-w)');
    expect(frame).toContain('max-width: 100%');
    expect(storefrontCoreCss).toMatch(
      /@media\s*\(min-width:\s*768px\)\s*\{\s*\.ogabassey-ad-slot-frame\s*\{\s*width:\s*var\(--ad-slot-w-lg\)/
    );
  });
  it('reserves the actual header height at mobile and desktop breakpoints', () => {
    const loadingCss = readFileSync(
      join(dirname(cssPath), 'storefront-header-loading.css'),
      'utf8'
    );
    expect(storefrontCoreCss).toMatch(
      /@import\s+['"]\.\/storefront-header-loading\.css['"]\s*;/
    );
    const headerSlot = cssRuleFor(
      '.ogabassey-header-chrome-loading',
      loadingCss
    );
    expect(headerSlot).toMatch(/min-height\s*:\s*132px/);
    expect(loadingCss).toMatch(
      /@media\s*\(min-width\s*:\s*768px\)\s*\{\s*\.ogabassey-header-chrome-loading\s*\{\s*min-height\s*:\s*128px;/
    );
  });

  it('allows search autocomplete suggestions to render above the secondary nav instead of being clipped by the black header row', () => {
    expect(cssRuleFor('.ogabassey-navbar__top')).toContain('overflow: visible');
    expect(cssRuleFor('.ogabassey-navbar__search-wrap')).toContain(
      'z-index: 30'
    );
  });

  it('does not keep the clipping and lower layer values that hid autocomplete suggestions', () => {
    expect(cssRuleFor('.ogabassey-navbar__top')).not.toContain(
      'overflow: hidden'
    );
    expect(cssRuleFor('.ogabassey-navbar__search-wrap')).not.toContain(
      'z-index: 10'
    );
  });

  it('dissolves the header slot wrapper once a header streams so sticky navbars keep full shell travel', () => {
    expect(cssRuleFor('.storefront-header-slot:has(header, nav)')).toContain(
      'display: contents'
    );
  });

  it('guarantees 24x24px minimum touch targets for Ogabassey and semantic fallback footer links', () => {
    const footerTargetsCss = readFileSync(
      join(dirname(cssPath), 'storefront-footer-targets.css'),
      'utf8'
    );
    expect(storefrontCoreCss).toMatch(
      /@import\s+['"]\.\/storefront-footer-targets\.css['"]\s*;/
    );

    const footerLinkRule = cssRuleFor(
      '.ogabassey-footer a,\n  footer[aria-label="Semantic storefront footer"] a',
      footerTargetsCss
    );
    expect(footerLinkRule).toContain('display: inline-flex');
    expect(footerLinkRule).toContain('min-height: 1.5rem');
    expect(footerLinkRule).toContain('min-width: 1.5rem');

    const addressLinkRule = cssRuleFor(
      '.ogabassey-footer address a',
      footerTargetsCss
    );
    expect(addressLinkRule).toContain('display: inline-block');
    expect(addressLinkRule).toContain('line-height: 1.5rem');
  });

  it('ships page skeleton fallback styles and desktop padding overrides inside core loading CSS', () => {
    const loadingCss = readFileSync(
      join(dirname(cssPath), 'storefront-header-loading.css'),
      'utf8'
    );
    expect(cssRuleFor('.storefront-page-skeleton', loadingCss)).toContain(
      'padding: 2rem 1rem'
    );
    expect(cssRuleFor('.storefront-page-skeleton__hero', loadingCss)).toContain(
      'rgba(17, 24, 39, 0.05)'
    );
    expect(loadingCss).toMatch(
      /@media\s*\(min-width:\s*768px\)\s*\{[\s\S]*\.storefront-page-skeleton\s*\{\s*padding-inline:\s*2rem;[\s\S]*\.storefront-page-skeleton__hero,\s*\.storefront-page-skeleton__body\s*\{\s*padding:\s*2rem;/
    );
  });
});

it('shares the footer palette between globals and the slim storefront shell', () => {
  const read = (path: string) =>
    readFileSync(join(dirname(cssPath), path), 'utf8');
  const tokens = 'storefront-theme-tokens.css';
  expect(read('../globals.css')).toContain(
    `@import './(storefront)/${tokens}'`
  );
  expect(read('storefront-foundation.css')).toContain(`@import "./${tokens}"`);
  for (const file of [
    'storefront-footer-targets.css',
    'ogabassey/footer-stamp.css',
  ]) {
    expect(read(file)).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  }
  expect(read(tokens)).toContain('footer[data-ogabassey-stamp]');
});

it('reserves the pending route above a streamed Ogabassey footer', () => {
  const css = readFileSync(
    join(dirname(cssPath), 'storefront-footer-targets.css'),
    'utf8'
  );
  expect(
    cssRuleFor(
      '.storefront-pending-shell:has(footer[data-ogabassey-stamp]) > .storefront-route-body',
      css.replace(/\s+/g, ' ')
    )
  ).toContain('min-height: 100svh');
});
