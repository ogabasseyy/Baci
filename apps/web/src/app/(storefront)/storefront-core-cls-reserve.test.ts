import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STOREFRONT_SHARED_LCP_COPY_CSS } from './storefront-lcp-copy-css';

const dir = dirname(fileURLToPath(import.meta.url));
const coreCss = readFileSync(join(dir, 'storefront-core.css'), 'utf8');
const headerLoadingCss = readFileSync(
  join(dir, 'storefront-header-loading.css'),
  'utf8'
);
const routeReserveCss = readFileSync(
  join(dir, 'storefront-route-reserve.css'),
  'utf8'
);

describe('storefront-route-reserve & LCP copy CLS reserves', () => {
  it('delivers route reserve rules via storefront-header-loading.css rather than storefront-core.css directly', () => {
    expect(coreCss).toMatch(
      /@import\s+['"]\.\/storefront-header-loading\.css['"];?/
    );
    expect(coreCss).not.toContain(
      '.storefront-route-body:not(:has(> :not(template, script, style, link)))'
    );
    expect(headerLoadingCss).toMatch(
      /@import\s+['"]\.\/storefront-route-reserve\.css['"];?/
    );
  });

  it.each([
    ['storefront-route-reserve.css', routeReserveCss],
    ['STOREFRONT_SHARED_LCP_COPY_CSS', STOREFRONT_SHARED_LCP_COPY_CSS],
  ])('reserves viewport height on streaming route bodies and OgaBassey-scoped header slot height in %s', (_name, css) => {
    expect(css).toMatch(
      /\.storefront-route-body:not\(:has\(>\s*:not\(template,\s*script,\s*style,\s*link\)\)\)\s*\{\s*min-height:\s*100dvh;\s*\}/
    );
    expect(css).not.toContain(
      ':where(.storefront-ppr-static-shell:has(.storefront-route-body))'
    );
    expect(css).toMatch(
      /:where\(\s*\.storefront-ppr-static-shell\.storefront-variant-ogabassey,\s*\.storefront-ppr-static-shell:has\(\s*\.storefront-variant-ogabassey,\s*\.ogabassey-storefront-shell,\s*\[data-ogabassey-index\]\s*\)\s*\)\s*\.storefront-header-slot:not\(\[data-hide-navigation="true"\]\):not\([\s\S]*?:has\(header,\s*nav\)[\s\S]*?\)\s*\{\s*min-height:\s*121px;\s*\}/
    );
    expect(css).toMatch(
      /@media\s*\(min-width:\s*768px\)\s*\{\s*:where\(\s*\.storefront-ppr-static-shell\.storefront-variant-ogabassey,\s*\.storefront-ppr-static-shell:has\(\s*\.storefront-variant-ogabassey,\s*\.ogabassey-storefront-shell,\s*\[data-ogabassey-index\]\s*\)\s*\)\s*\.storefront-header-slot:not\(\[data-hide-navigation="true"\]\):not\([\s\S]*?:has\(header,\s*nav\)[\s\S]*?\)\s*\{\s*min-height:\s*128px;\s*\}/
    );
  });
});
