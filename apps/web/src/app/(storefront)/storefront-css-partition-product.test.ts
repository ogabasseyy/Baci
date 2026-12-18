import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readStorefrontFile } from './storefront-css-partition-read';

describe('Product route styles', () => {
  it('ships semantic styles with the below-fold server markup and keeps interactive styles deferred', () => {
    const deferredPdpCss = readStorefrontFile(
      'storefront-ogabassey-pdp-deferred.css'
    );

    expect(deferredPdpCss).not.toContain('storefront-pdp-semantic.css');
    const categoryRoute = '[slug]/(catalog)/(pdp)/[category]/[productSlug]';
    expect(readStorefrontFile(`${categoryRoute}/page.tsx`)).toContain(
      'return renderCategoryProductShell('
    );
    expect(
      readStorefrontFile(`${categoryRoute}/render-category-product-shell.tsx`)
    ).toContain('<CategoryProductPageContent');
    for (const file of [
      `${categoryRoute}/category-product-page-content.tsx`,
      '[slug]/(catalog)/(pdp)/products/[productSlug]/product-page-runtime.tsx',
    ]) {
      expect(readStorefrontFile(file)).toContain(
        '<StorefrontPdpSemanticStyle />'
      );
    }
    expect(deferredPdpCss).toMatch(
      /@import\s+['"]\.\/storefront-pdp-tabs\.css['"];?/
    );
    expect(deferredPdpCss).toMatch(
      /@import\s+['"]\.\/storefront-pdp-reviews\.css['"];?/
    );
  });

  it('validates OgaBassey category PDP route imports critical CSS in page, excludes PDP loading boundary, and keeps full PDP CSS on the generic client implementation', () => {
    const categoryPdpPage = readStorefrontFile(
      '[slug]/(catalog)/(pdp)/[category]/[productSlug]/page.tsx'
    );
    const defaultRenderer = readStorefrontFile(
      '[slug]/(catalog)/(pdp)/[category]/[productSlug]/default-product-page-renderer.tsx'
    );
    const defaultDetailClient = readStorefrontFile(
      '[slug]/(catalog)/(pdp)/[category]/[productSlug]/default-product-detail-client.tsx'
    );

    expect(categoryPdpPage).toMatch(
      /import\s+['"]@\/app\/\(storefront\)\/storefront-pdp-critical\.css['"];?/
    );
    expect(
      existsSync(
        join(
          dirname(fileURLToPath(import.meta.url)),
          '[slug]/(catalog)/(pdp)/[category]/[productSlug]/loading.tsx'
        )
      )
    ).toBe(false);
    expect(
      existsSync(
        join(
          dirname(fileURLToPath(import.meta.url)),
          '[slug]/(catalog)/loading.tsx'
        )
      )
    ).toBe(false);
    // The deduplicated loading sheet must stay deleted, not just unimported.
    expect(
      existsSync(
        join(
          dirname(fileURLToPath(import.meta.url)),
          'storefront-ogabassey-pdp-loading.css'
        )
      )
    ).toBe(false);
    const genericProductDetail = readStorefrontFile(
      '[slug]/(catalog)/(pdp)/products/[productSlug]/product-detail-client.tsx'
    );
    expect(categoryPdpPage).not.toMatch(/storefront-pdp\.css/);
    expect(defaultRenderer).not.toMatch(/storefront-pdp\.css/);
    expect(genericProductDetail).toMatch(
      /import\s+['"]@\/app\/\(storefront\)\/storefront-pdp\.css['"];?/
    );
    expect(defaultDetailClient).not.toMatch(/storefront-pdp\.css/);

    const pdpCss = readStorefrontFile('storefront-pdp.css');
    expect(pdpCss).not.toContain(
      '[slug]/(catalog)/(pdp)/[category]/[productSlug]/loading.tsx'
    );
    expect(pdpCss).toContain('@source "./[slug]/storefront-loading-ui.tsx";');
    expect(pdpCss).toContain(
      '@source "../../components/storefront/ogabassey/storefront-loading-ui.tsx";'
    );
  });
});
