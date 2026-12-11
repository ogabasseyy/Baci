// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

describe('storefront route-scoped repairs index CSS', () => {
  it('compiles repairs index styles under 65 KB without repair-booking wizard utilities', async () => {
    const from = fileURLToPath(
      new URL('./storefront-repairs.css', import.meta.url)
    );
    const result = await postcss([tailwind({ optimize: true })]).process(
      await readFile(from, 'utf8'),
      { from, map: false }
    );
    expect(result.css.length).toBeLessThan(65_000);
    for (const selector of [
      '.min-h-screen',
      '.items-center',
      '.flex-col',
      '.bg-store-primary',
      '.min-h-\\[200px\\]',
      '.min-h-\\[900px\\]',
      '.rounded-3xl',
    ]) {
      expect(result.css).toContain(selector);
    }
    expect(result.css).not.toContain('.min-h-\\[100px\\]');
    expect(result.css).not.toContain(`.${['border', '14'].join('-')}`);
  }, 20_000);

  it('retains required consent, chrome, autocomplete, and overlay sources in storefront-repairs.css', async () => {
    const repairsCss = await readFile(
      new URL('./storefront-repairs.css', import.meta.url),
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
      expect(repairsCss).toContain(`@source "${sourcePath}";`);
    }
    expect(repairsCss).toContain('@source not "../../**/*.test.tsx";');
  });
});
