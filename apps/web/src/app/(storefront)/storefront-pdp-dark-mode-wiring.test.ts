// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { readStorefrontFile } from './storefront-css-partition-read';
import { STOREFRONT_PDP_SEMANTIC_CSS } from './storefront-pdp-semantic-css';

describe('OgaBassey PDP dark-mode CSS partition wiring', () => {
  it('overrides Tailwind prose variables on .prose.ogabassey-pdp-tabs__rich-text outside @layer via storefront-pdp-tabs-contrast.css', async () => {
    const deferredSource = readStorefrontFile(
      'storefront-ogabassey-pdp-deferred.css'
    );
    expect(deferredSource).toMatch(
      /@import\s+["']\.\/storefront-pdp-tabs\.css["'];/
    );
    expect(deferredSource).not.toMatch(/storefront-pdp-tabs-contrast\.css/);

    const from = fileURLToPath(
      new URL('./storefront-pdp-tabs-contrast.css', import.meta.url)
    );
    const contrastSource = await readFile(from, 'utf8');

    const { css } = await postcss([tailwind({ optimize: true })]).process(
      contrastSource,
      { from, map: false }
    );

    const root = postcss.parse(css);
    let foundUnlayeredRichTextProse = false;
    let richTextProseDecls = '';
    let foundDarkRichTextLinks = false;

    root.walkRules((rule) => {
      const isInLayer = (() => {
        let parent: postcss.Node | undefined = rule.parent;
        while (parent) {
          if (
            parent.type === 'atrule' &&
            (parent as postcss.AtRule).name === 'layer'
          ) {
            return true;
          }
          parent = parent.parent;
        }
        return false;
      })();

      if (
        !isInLayer &&
        rule.selector.includes('.prose.ogabassey-pdp-tabs__rich-text') &&
        !rule.selector.includes(':where(') &&
        !rule.selector.includes('.storefront-variant-ogabassey')
      ) {
        foundUnlayeredRichTextProse = true;
        rule.walkDecls((decl) => {
          richTextProseDecls += `${decl.prop}:${decl.value};`;
        });
      }

      if (
        rule.selector.includes(
          '.storefront-variant-ogabassey.storefront-mode-system'
        ) &&
        rule.selector.includes('.prose.ogabassey-pdp-tabs__rich-text')
      ) {
        rule.walkDecls('--tw-prose-links', (decl) => {
          if (decl.value.includes('--storefront-dark-accent')) {
            foundDarkRichTextLinks = true;
          }
        });
      }
    });

    expect(foundUnlayeredRichTextProse).toBe(true);
    expect(richTextProseDecls).toContain('--tw-prose-body:');
    expect(richTextProseDecls).toContain('--store-background-text');
    expect(richTextProseDecls).toContain('--tw-prose-headings:');
    expect(richTextProseDecls).toContain('--tw-prose-bold:');
    expect(richTextProseDecls).toContain('color:var(--tw-prose-body)');
    expect(richTextProseDecls).not.toContain('--tw-prose-invert-');
    expect(foundDarkRichTextLinks).toBe(true);
  });

  it('remaps PDP primary-accent text, border, and focus indicators to --storefront-dark-accent in system dark mode without changing light mode or filled buttons', () => {
    const criticalCss = readStorefrontFile('storefront-pdp-critical.css');
    const summaryCss = readStorefrontFile(
      'storefront-pdp-critical-summary.css'
    );
    const commerceCss = readStorefrontFile(
      'storefront-pdp-critical-commerce.css'
    );
    const summaryDarkCss = readStorefrontFile(
      'storefront-pdp-critical-summary-dark.css'
    );
    const semanticCss = STOREFRONT_PDP_SEMANTIC_CSS;
    const tabsContrastCss = readStorefrontFile(
      'storefront-pdp-tabs-contrast.css'
    );
    const pdpPage = readStorefrontFile(
      '[slug]/(catalog)/(pdp)/[category]/[productSlug]/page.tsx'
    );

    expect(pdpPage).not.toContain('storefront-pdp-semantic.css');
    expect(pdpPage).toMatch(
      /import\s+['"]@\/app\/\(storefront\)\/storefront-pdp-critical-summary\.css['"];\s*import\s+['"]@\/app\/\(storefront\)\/storefront-pdp-critical-summary-dark\.css['"];/
    );
    expect(pdpPage).toMatch(
      /import\s+['"]@\/app\/\(storefront\)\/storefront-pdp-description-critical\.css['"];/
    );
    expect(
      readStorefrontFile('storefront-pdp-description-critical.css')
    ).toMatch(/@import\s+["']\.\/storefront-pdp-tabs-contrast\.css["'];/);
    expect(criticalCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system[\s\S]*\[data-ogabassey-pdp-brand\][\s\S]*\[data-ogabassey-pdp-price\][\s\S]*color:\s*var\(--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\);/
    );
    expect(summaryDarkCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system[\s\S]*\[data-ogabassey-pdp-commerce-eyebrow\][\s\S]*\[data-ogabassey-pdp-commerce-variant-label\] strong[\s\S]*\[data-ogabassey-pdp-commerce-quantity\] button:not\(:disabled\)[\s\S]*\[data-ogabassey-pdp-commerce-blocker\]\[data-attention="true"\][\s\S]*color:\s*var\(--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\);/
    );
    expect(summaryDarkCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system[\s\S]*\[data-ogabassey-pdp-commerce-secondary-action\][\s\S]*color:\s*var\(--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\);/
    );
    expect(summaryDarkCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system\s+\[data-ogabassey-pdp-commerce-variant-option\]\[data-selected="true"\][\s\S]*background:\s*var\(\s*--storefront-dark-foreground,[\s\S]*color:\s*var\(\s*--storefront-dark-background,/
    );
    expect(summaryDarkCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system\s+\[data-ogabassey-pdp-commerce-variant-option\]:focus-visible\s*\{[\s\S]*border-color:\s*var\(\s*--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\s*\);[\s\S]*box-shadow:[\s\S]*0 0 0 4px var\(--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\);/
    );
    expect(summaryDarkCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system\s+\[data-ogabassey-pdp-commerce-quantity\]\s*\{\s*border-color:\s*var\(\s*--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\s*\);/
    );
    expect(summaryDarkCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system\s+\[data-ogabassey-pdp-commerce-quantity\]\s+button:focus-visible\s*\{\s*outline-color:\s*var\(\s*--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\s*\);/
    );
    expect(semanticCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system[\s\S]*\[data-ogabassey-pdp-server-details-eyebrow\][\s\S]*\.ogabassey-pdp-semantic-card__link[\s\S]*\.ogabassey-pdp-semantic-card-grid__eyebrow[\s\S]*color:\s*var\(--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\);/
    );
    expect(tabsContrastCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system[\s\S]*\.ogabassey-pdp-tabs__tab\[data-active="true"\][\s\S]*color:\s*var\(--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\);/
    );

    // The redesign badge uses the current theme surface and its paired text color.
    expect(criticalCss).toMatch(
      /\[data-ogabassey-pdp-condition\]\s*\{[^}]*background:\s*var\(--store-background,\s*#fff\);[^}]*color:\s*var\(--store-background-text,\s*#171717\);/
    );
    // The filled CTA still uses the primary fill and matching text token.
    expect(summaryCss).toContain(
      '@import "./storefront-pdp-critical-commerce.css";'
    );
    expect(commerceCss).toMatch(
      /\[data-ogabassey-pdp-commerce-primary-action\]\s*\{[\s\S]*?background:\s*var\(--store-primary,\s*#d62027\);[\s\S]*?color:\s*var\(--store-on-primary,\s*#ffffff\);/
    );
  });

  it('uses ProductRailPrice with text-store-primary utility instead of inline --store-primary color on PDP related-product rails and remaps it under the OgaBassey shell', () => {
    const brandProducts = readStorefrontFile(
      '../../components/storefront/brand-products.tsx'
    );
    const priceRangeProducts = readStorefrontFile(
      '../../components/storefront/price-range-products.tsx'
    );
    const productRailPrice = readStorefrontFile(
      '../../components/storefront/product-rail-price.tsx'
    );
    const darkUtilitiesCss = readStorefrontFile(
      'storefront-ogabassey-dark-mode-utilities.css'
    );

    expect(brandProducts).not.toContain(
      "style={{ color: 'var(--store-primary)' }}"
    );
    expect(brandProducts).toContain('ProductRailPrice');
    expect(priceRangeProducts).not.toContain(
      "style={{ color: 'var(--store-primary)' }}"
    );
    expect(priceRangeProducts).toContain('ProductRailPrice');
    expect(productRailPrice).toContain('text-store-primary');
    expect(darkUtilitiesCss).toMatch(
      /\.storefront-variant-ogabassey\.storefront-mode-system\s+\.ogabassey-storefront-shell\s+:is\([\s\S]*?\.text-store-primary[\s\S]*?\)\s*\{\s*color:\s*var\(--storefront-dark-accent\);/
    );
  });

  it('adds mobile bottom scroll clearance for PDP purchase controls above the floating launcher', () => {
    const commerceCss = readStorefrontFile(
      'storefront-pdp-critical-commerce.css'
    );
    expect(commerceCss).toMatch(
      /@media \(max-width:\s*767\.98px\)\s*\{\s*\[data-ogabassey-pdp-commerce-controls\]\s*\{\s*scroll-margin-bottom:\s*6rem;\s*\}\s*\}/
    );
  });
});
