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
});
