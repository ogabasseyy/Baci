// @vitest-environment node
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

function parseColorMixAlpha(value: string): number {
  const match = value.match(/(\d+(?:\.\d+)?)%\s*,\s*transparent\s*\)/);
  if (!match) {
    throw new Error(`Expected color-mix percentage in: ${value}`);
  }
  return Number.parseFloat(match[1]) / 100;
}

describe('OgaBassey PDP dark-mode WCAG AA contrast math', () => {
  it('inverts selected variant pills on dark surfaces with AA contrast', () => {
    const root = postcss.parse(
      readStorefrontFile('storefront-pdp-critical-summary-dark.css')
    );
    const backgrounds: string[] = [];
    const colors: string[] = [];
    root.walkRules((rule) => {
      if (rule.selector.includes('[data-selected="true"]')) {
        rule.walkDecls('background', (decl) => {
          backgrounds.push(decl.value);
        });
        rule.walkDecls('color', (decl) => {
          colors.push(decl.value);
        });
      }
    });
    expect(backgrounds).toContain(
      'var(\n        --storefront-dark-foreground,\n        var(--store-background-text, #f9fafb)\n      )'
    );
    expect(colors).toContain(
      'var(\n        --storefront-dark-background,\n        var(--store-background, #0a0a0a)\n      )'
    );
    expect(
      contrastRatio(
        OGABASSEY_DARK_TOKENS.background,
        OGABASSEY_DARK_TOKENS.foreground
      )
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('meets WCAG 2.1 AA (>= 4.5:1 text, >= 3:1 non-text) for declared dark tokens and color-mix alphas across dark surfaces', () => {
    const darkSurfaces = [
      OGABASSEY_DARK_TOKENS.background,
      '#111111',
      '#141414',
      '#171717',
      OGABASSEY_DARK_TOKENS.card,
      '#1F1F1F',
      OGABASSEY_DARK_TOKENS.muted,
    ];
    const tabsContrastRoot = postcss.parse(
      readStorefrontFile('storefront-pdp-tabs-contrast.css')
    );

    const proseTextMixProps = new Map<string, number>();
    const parsedAlphas: { disabledAction?: number; figcaption?: number } = {};

    tabsContrastRoot.walkRules((rule) => {
      if (rule.selector === '.prose.ogabassey-pdp-tabs__rich-text') {
        for (const prop of [
          '--tw-prose-body',
          '--tw-prose-lead',
          '--tw-prose-counters',
          '--tw-prose-bullets',
          '--tw-prose-captions',
        ]) {
          rule.walkDecls(prop, (decl) => {
            proseTextMixProps.set(prop, parseColorMixAlpha(decl.value));
          });
        }
      }
      if (rule.selector.includes('.ogabassey-pdp-tabs__disabled-action')) {
        rule.walkDecls('color', (decl) => {
          parsedAlphas.disabledAction = parseColorMixAlpha(decl.value);
        });
      }
      if (rule.selector.includes(':where(figcaption)')) {
        rule.walkDecls('color', (decl) => {
          parsedAlphas.figcaption = parseColorMixAlpha(decl.value);
        });
      }
    });

    expect(proseTextMixProps.size).toBe(5);
    expect(parsedAlphas.disabledAction).toBeDefined();
    expect(parsedAlphas.figcaption).toBeDefined();
    const disabledActionAlpha = parsedAlphas.disabledAction ?? 0;
    const figcaptionAlpha = parsedAlphas.figcaption ?? 0;

    for (const surface of darkSurfaces) {
      // Accent text, borders, and focus rings (--storefront-dark-accent)
      expect(
        contrastRatio(OGABASSEY_DARK_TOKENS.accent, surface)
      ).toBeGreaterThanOrEqual(4.5);

      // Selected variant option tinted surface (7% primary over dark card/bg)
      const selectedSurface = compositeOver('#D62027', surface, 0.07);
      expect(
        contrastRatio(OGABASSEY_DARK_TOKENS.accent, selectedSurface)
      ).toBeGreaterThanOrEqual(4.5);

      // Declared color-mix rich-text foregrounds composited over each dark surface
      for (const alpha of proseTextMixProps.values()) {
        expect(
          contrastRatio(
            compositeOver(OGABASSEY_DARK_TOKENS.foreground, surface, alpha),
            surface
          )
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrastRatio(
          compositeOver(
            OGABASSEY_DARK_TOKENS.foreground,
            surface,
            figcaptionAlpha
          ),
          surface
        )
      ).toBeGreaterThanOrEqual(4.5);
    }

    // Disabled action composited over dark tab panel (#0a0a0a) and dark card (#1a1a1a)
    for (const panelSurface of [
      OGABASSEY_DARK_TOKENS.background,
      OGABASSEY_DARK_TOKENS.card,
    ]) {
      expect(
        contrastRatio(
          compositeOver(
            OGABASSEY_DARK_TOKENS.accent,
            panelSurface,
            disabledActionAlpha
          ),
          panelSurface
        )
      ).toBeGreaterThanOrEqual(4.5);
    }

    // Light mode brand red on white and white text on filled brand-red buttons remain AA compliant.
    expect(contrastRatio('#D62027', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#FFFFFF', '#D62027')).toBeGreaterThanOrEqual(4.5);
  });
});
