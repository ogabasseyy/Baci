// @vitest-environment node
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const pages = new URL(
  '../../components/storefront/ogabassey/pages/',
  import.meta.url
);

describe('storefront palettes', () => {
  it.each([
    {
      path: './saved-page.css',
      prefix: 'wish',
      action: '.oga-wishlist-cta',
      actionColor: 'primary',
    },
    {
      path: './checkout/components/payment-handoff.module.css',
      prefix: 'handoff',
      action: '.primary',
      actionColor: 'action',
    },
  ])('inherits merchant colors in $path in both modes', ({
    path,
    prefix,
    action,
    actionColor,
  }) => {
    const css = postcss.parse(readFileSync(new URL(path, pages), 'utf8'));
    for (const [role, token] of [
      ['paper', 'background'],
      ['card', 'surface'],
      ['soft', 'secondary'],
      ['ink', 'background-text'],
      ['line', 'border'],
      [actionColor, 'primary'],
      [`${actionColor}-ink`, 'primary-text'],
    ]) {
      const values: string[] = [];
      css.walkDecls(`--${prefix}-${role}`, (decl) => {
        values.push(decl.value);
      });
      expect(values).toHaveLength(1);
      expect(values[0]).toMatch(new RegExp(`var\\(--store-${token}[,)]`));
    }

    const colors = new Map<string, string>();
    css.walkRules(action, (rule) => {
      rule.walkDecls(/^(background|color)$/, (decl) => {
        colors.set(decl.prop, decl.value);
      });
    });
    expect(colors.get('background')).toBe(`var(--${prefix}-${actionColor})`);
    expect(colors.get('color')).toBe(`var(--${prefix}-${actionColor}-ink)`);
  });

  it('derives index tokens from merchant theme tokens and wires pre-hydration system dark canvas', () => {
    const indexCss = postcss.parse(
      readFileSync(
        new URL(
          './[slug]/(catalog)/(listing)/ogabassey-index.css',
          import.meta.url
        ),
        'utf8'
      )
    );
    const indexVars = new Map<string, string>();
    indexCss.walkRules('[data-ogabassey-index]', (rule) => {
      rule.walkDecls(/^--index-/, (decl) => {
        if (!indexVars.has(decl.prop)) {
          indexVars.set(decl.prop, decl.value);
        }
      });
    });

    expect(indexVars.get('--index-paper')).toMatch(
      /var\(--store-background[,)]/
    );
    expect(indexVars.get('--index-card')).toMatch(/var\(--store-surface[,)]/);
    expect(indexVars.get('--index-ink')).toMatch(
      /var\(--store-background-text[,)]/
    );
    expect(indexVars.get('--index-line')).toMatch(/var\(--store-border[,)]/);
    expect(indexVars.get('--index-accent')).toMatch(/var\(--store-primary[,)]/);

    const darkTokens = readFileSync(
      new URL('./storefront-ogabassey-dark-mode-tokens.css', import.meta.url),
      'utf8'
    );
    expect(darkTokens).toContain('body:has([data-ogabassey-index])');
    expect(darkTokens).toContain(
      '.storefront-ppr-static-shell:has([data-ogabassey-index])'
    );
  });
});
