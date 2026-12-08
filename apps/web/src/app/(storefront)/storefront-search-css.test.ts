// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

describe('storefront route-scoped search CSS', () => {
  it('compiles search styles under 90 KB without category carousel or utility modal bloat', async () => {
    const from = fileURLToPath(
      new URL('./storefront-search.css', import.meta.url)
    );
    const result = await postcss([tailwind({ optimize: true })]).process(
      await readFile(from, 'utf8'),
      { from, map: false }
    );
    expect(result.css.length).toBeLessThan(90_000);
    for (const selector of [
      '.grid-cols-2',
      '.items-center',
      '.flex-col',
      '.min-h-\\[200px\\]',
      '.min-h-\\[900px\\]',
      '.bg-store-primary',
      '.aspect-square',
      '.line-clamp-2',
      '.min-h-11',
      '.w-screen',
      '.h-full',
      '.w-full',
      '.min-h-6',
      '.min-w-6',
      '.max-h-\\[400px\\]',
      '.-translate-y-1\\/2',
      '.max-h-\\[90dvh\\]',
      '.tracking-\\[0\\.12em\\]',
      '.max-w-\\[70\\%\\]',
      '.rounded-tl-none',
      '.max-w-\\[85\\%\\]',
      '.tracking-widest',
      '.slide-in-from-bottom-2',
      '.file\\:mr-4',
      // Comparison tray (search-comparison.tsx)
      '.scroll-mt-24',
      '.border-store-background-text\\/15',
      '.overflow-x-auto',
      // Refinement sheet & fields (search-refinements + ui/sheet.tsx)
      '.pb-\\[env\\(safe-area-inset-bottom\\)\\]',
      '.border-store-background-text\\/20',
      '.bg-black\\/80',
      '.inset-0',
      'slide-in-from-right',
      // Semantic footer fallback (storefront-layout-chrome.tsx)
      '.md\\:min-h-\\[350px\\]',
      '.md\\:min-h-\\[560px\\]',
      '.lg\\:min-h-\\[420px\\]',
      '.max-w-\\[1400px\\]',
      '.text-store-background-text\\/75',
      // Deferred footer & cart chrome (Footer.tsx, CartSidebar.tsx)
      '.lg\\:grid-cols-4',
      '.tracking-wider',
      '.z-80',
    ]) {
      expect(result.css).toContain(selector);
    }
    expect(result.css).not.toContain('.slide-in-from-top-1');
    expect(result.css).not.toContain(`.${['border', '14'].join('-')}`);

    const searchLayout = await readFile(
      new URL(
        './[slug]/(catalog)/(listing)/search/layout.tsx',
        import.meta.url
      ),
      'utf8'
    );
    expect(searchLayout).toContain('storefront-eager-search-css-layout');
    const eagerSearchLayout = await readFile(
      new URL('./storefront-eager-search-css-layout.tsx', import.meta.url),
      'utf8'
    );
    expect(eagerSearchLayout).toContain('storefront-search.css');
  }, 20_000);

  it('retains required consent, chrome, autocomplete, and overlay sources in storefront-search.css', async () => {
    const searchCss = await readFile(
      new URL('./storefront-search.css', import.meta.url),
      'utf8'
    );
    for (const sourcePath of [
      '../../components/storefront/cookie-consent.tsx',
      '../../components/themed/themed-button.tsx',
      '../../components/ui/button.tsx',
      '../../components/storefront/ogabassey/storefront-layout-chrome.tsx',
      '../../components/storefront/ogabassey/storefront-deferred-footer-chrome.tsx',
      '../../components/storefront/ogabassey/components/Footer.tsx',
      '../../components/storefront/ogabassey/components/FooterAppPayments.tsx',
      '../../components/storefront/ogabassey/components/GadgetPattern.tsx',
      '../../components/storefront/ogabassey/components/Logo.tsx',
      '../../components/storefront/search-autocomplete*.tsx',
      '../../components/storefront/ogabassey/components/CheckoutIdentityModal.tsx',
      '../../components/storefront/ogabassey/pages/cart-assurance-row.tsx',
    ]) {
      expect(searchCss).toContain(`@source "${sourcePath}";`);
    }
    expect(searchCss).toContain('@source not "../../**/*.test.tsx";');
  });
});
