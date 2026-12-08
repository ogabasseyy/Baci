// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

describe('storefront route-scoped swap CSS', () => {
  it('compiles swap styles under 60 KB without unrelated repair-booking wizard utilities', async () => {
    const from = fileURLToPath(
      new URL('./storefront-swap.css', import.meta.url)
    );
    const result = await postcss([tailwind({ optimize: true })]).process(
      await readFile(from, 'utf8'),
      { from, map: false }
    );
    expect(result.css.length).toBeLessThan(60_000);
    for (const selector of [
      '.items-center',
      '.flex-col',
      '.bg-store-primary',
      '.min-h-\\[200px\\]',
      '.min-h-\\[900px\\]',
      '.sr-only',
    ]) {
      expect(result.css).toContain(selector);
    }
    expect(result.css).not.toContain('.min-h-\\[100px\\]');
    expect(result.css).not.toContain(`.${['border', '14'].join('-')}`);
  }, 20_000);

  it('retains required consent, chrome, autocomplete, and overlay sources in storefront-swap.css', async () => {
    const swapCss = await readFile(
      new URL('./storefront-swap.css', import.meta.url),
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
      expect(swapCss).toContain(`@source "${sourcePath}";`);
    }
    expect(swapCss).toContain('@source not "../../**/*.test.tsx";');
  });
});
