import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STOREFRONT_SHARED_LCP_COPY_CSS } from './storefront-lcp-copy-css';

const dir = dirname(fileURLToPath(import.meta.url));
const coreCss = readFileSync(join(dir, 'storefront-core.css'), 'utf8');

describe('storefront-core & LCP copy CLS reserves', () => {
  it.each([
    ['storefront-core.css', coreCss],
    ['STOREFRONT_SHARED_LCP_COPY_CSS', STOREFRONT_SHARED_LCP_COPY_CSS],
  ])('reserves viewport height on streaming route bodies and default header slot height in %s', (_name, css) => {
    expect(css).toMatch(
      /\.storefront-route-body:not\(:has\(>\s*:not\(template,\s*script,\s*style,\s*link\)\)\)\s*\{\s*min-height:\s*100dvh;\s*\}/
    );
    expect(css).toMatch(
      /:where\(\.storefront-ppr-static-shell:has\(\.storefront-route-body\)\)\s*\.storefront-header-slot:not\(\[data-hide-navigation="true"\]\):not\([\s\S]*?:has\(header,\s*nav\)[\s\S]*?\)\s*\{\s*min-height:\s*121px;\s*\}/
    );
    expect(css).toMatch(
      /@media\s*\(min-width:\s*768px\)\s*\{\s*:where\(\.storefront-ppr-static-shell:has\(\.storefront-route-body\)\)\s*\.storefront-header-slot:not\(\[data-hide-navigation="true"\]\):not\([\s\S]*?:has\(header,\s*nav\)[\s\S]*?\)\s*\{\s*min-height:\s*128px;\s*\}/
    );
  });
});
