// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { OGABASSEY_DARK_TOKENS } from '@/components/storefront/ogabassey/dark-mode-tokens';
import { readStorefrontFile } from './storefront-css-partition-read';

function srgbChannelToLinear(channel: number): number {
  const normalized = channel / 255;
  return normalized <= 0.04045
    ? normalized / 12.92
    : ((normalized + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const normalized = hex.replace('#', '');
  const r = Number.parseInt(normalized.slice(0, 2), 16);
  const g = Number.parseInt(normalized.slice(2, 4), 16);
  const b = Number.parseInt(normalized.slice(4, 6), 16);
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function compositeOver(
  foregroundHex: string,
  backgroundHex: string,
  alpha: number
): string {
  const fg = foregroundHex.replace('#', '');
  const bg = backgroundHex.replace('#', '');
  const mixChannel = (offset: number) =>
    Math.round(
      Number.parseInt(fg.slice(offset, offset + 2), 16) * alpha +
        Number.parseInt(bg.slice(offset, offset + 2), 16) * (1 - alpha)
    )
      .toString(16)
      .padStart(2, '0');
  return `#${mixChannel(0)}${mixChannel(2)}${mixChannel(4)}`;
}

describe('OgaBassey PDP dark-mode WCAG AA contrast', () => {
  it('meets WCAG 2.1 AA (>= 4.5:1) for dark-mode accent and rich-text tokens across dark surfaces', () => {
    const darkSurfaces = [
      OGABASSEY_DARK_TOKENS.background,
      '#111111',
      '#141414',
      '#171717',
      OGABASSEY_DARK_TOKENS.card,
      '#1F1F1F',
      OGABASSEY_DARK_TOKENS.muted,
    ];

    for (const surface of darkSurfaces) {
      expect(
        contrastRatio(OGABASSEY_DARK_TOKENS.accent, surface)
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(
          compositeOver(OGABASSEY_DARK_TOKENS.foreground, surface, 0.82),
          surface
        )
      ).toBeGreaterThanOrEqual(4.5);
    }

    // Light mode brand red on white and white text on filled brand-red buttons remain AA compliant.
    expect(contrastRatio('#D62027', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#FFFFFF', '#D62027')).toBeGreaterThanOrEqual(4.5);
  });

  it('overrides Tailwind prose variables on .prose.ogabassey-pdp-tabs__rich-text outside @layer', async () => {
    const from = fileURLToPath(
      new URL('./storefront-ogabassey-pdp-deferred.css', import.meta.url)
    );
    const { css } = await postcss([tailwind({ optimize: true })]).process(
      await readFile(from, 'utf8'),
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

  it('remaps PDP primary-accent text selectors to --storefront-dark-accent in system dark mode without changing light mode or filled buttons', () => {
    const criticalCss = readStorefrontFile('storefront-pdp-critical.css');
    const summaryCss = readStorefrontFile(
      'storefront-pdp-critical-summary.css'
    );
    const semanticCss = readStorefrontFile('storefront-pdp-semantic.css');
    const tabsCss = readStorefrontFile('storefront-pdp-tabs.css');

    expect(criticalCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system[\s\S]*\[data-ogabassey-pdp-brand\][\s\S]*\[data-ogabassey-pdp-price\][\s\S]*color:\s*var\(--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\);/
    );
    expect(summaryCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system[\s\S]*\[data-ogabassey-pdp-commerce-eyebrow\][\s\S]*\[data-ogabassey-pdp-commerce-variant-label\] strong[\s\S]*\[data-ogabassey-pdp-commerce-quantity\] button:not\(:disabled\)[\s\S]*\[data-ogabassey-pdp-commerce-blocker\]\[data-attention="true"\][\s\S]*color:\s*var\(--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\);/
    );
    expect(summaryCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system[\s\S]*\[data-ogabassey-pdp-commerce-variant-option\]\[data-selected="true"\][\s\S]*\[data-ogabassey-pdp-commerce-secondary-action\][\s\S]*color:\s*var\(--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\);/
    );
    expect(summaryCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system\s+\[data-ogabassey-pdp-commerce-quantity\]\s*\{\s*border-color:\s*var\(\s*--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\s*\);/
    );
    expect(summaryCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system\s+\[data-ogabassey-pdp-commerce-quantity\]\s+button:focus-visible\s*\{\s*outline-color:\s*var\(\s*--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\s*\);/
    );
    expect(semanticCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system[\s\S]*\[data-ogabassey-pdp-server-details-eyebrow\][\s\S]*\.ogabassey-pdp-semantic-card__link[\s\S]*\.ogabassey-pdp-semantic-card-grid__eyebrow[\s\S]*color:\s*var\(--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\);/
    );
    expect(tabsCss).toMatch(
      /@media \(prefers-color-scheme: dark\)[\s\S]*\.storefront-variant-ogabassey\.storefront-mode-system[\s\S]*\.ogabassey-pdp-tabs__tab\[data-active="true"\][\s\S]*color:\s*var\(--storefront-dark-accent,\s*var\(--store-primary,\s*#d62027\)\);/
    );

    // Filled primary CTA and condition badge keep solid primary fill with white text.
    expect(criticalCss).toMatch(
      /\[data-ogabassey-pdp-condition\]\s*\{[\s\S]*?background:\s*var\(--store-primary,\s*#d62027\);[\s\S]*?color:\s*var\(--store-primary-text,\s*#ffffff\);/
    );
    expect(summaryCss).toMatch(
      /\[data-ogabassey-pdp-commerce-primary-action\]\s*\{[\s\S]*?background:\s*var\(--store-primary,\s*#d62027\);[\s\S]*?color:\s*var\(--store-on-primary,\s*#ffffff\);/
    );
  });

  it('uses text-store-primary utility instead of inline --store-primary color on PDP related-product rails and remaps it under the OgaBassey shell', () => {
    const brandProducts = readStorefrontFile(
      '../../components/storefront/brand-products.tsx'
    );
    const priceRangeProducts = readStorefrontFile(
      '../../components/storefront/price-range-products.tsx'
    );
    const darkUtilitiesCss = readStorefrontFile(
      'storefront-ogabassey-dark-mode-utilities.css'
    );

    expect(brandProducts).not.toContain(
      "style={{ color: 'var(--store-primary)' }}"
    );
    expect(brandProducts).toContain('text-store-primary');
    expect(priceRangeProducts).not.toContain(
      "style={{ color: 'var(--store-primary)' }}"
    );
    expect(priceRangeProducts).toContain('text-store-primary');
    expect(darkUtilitiesCss).toMatch(
      /\.storefront-variant-ogabassey\.storefront-mode-system\s+\.ogabassey-storefront-shell\s+:is\([\s\S]*?\.text-store-primary[\s\S]*?\)\s*\{\s*color:\s*var\(--storefront-dark-accent\);/
    );
  });
});
