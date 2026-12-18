import { render } from '@testing-library/react';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { AccessHeroStyle } from './access-hero-style';

describe('AccessHeroStyle', () => {
  it('inlines compacted critical redesign hero CSS without external stylesheet links', () => {
    render(<AccessHeroStyle />);

    const styles = Array.from(document.querySelectorAll('style'));
    expect(styles.length).toBeGreaterThan(0);

    let hasAccessRule = false;
    let hasServiceNavRule = false;
    let hasComments = false;

    for (const style of styles) {
      const css = style.textContent ?? '';
      if (css.includes('/*')) hasComments = true;
      const root = postcss.parse(css);
      root.walkRules((rule) => {
        if (rule.selector === '.oga-access') hasAccessRule = true;
        if (rule.selector === '.oa-service-nav') hasServiceNavRule = true;
      });
    }

    expect(hasComments).toBe(false);
    expect(hasAccessRule).toBe(true);
    expect(hasServiceNavRule).toBe(true);
    expect(document.querySelector('link[rel="stylesheet"]')).toBeNull();
  });

  it('derives mobile hero surface from storefront theme tokens without hardcoded light-dark override', () => {
    render(<AccessHeroStyle />);

    const css = Array.from(document.querySelectorAll('style'))
      .map((style) => style.textContent ?? '')
      .join('\n');

    expect(css).toContain(
      '--oa-peach:color-mix(in srgb,var(--oa-paper) 89%,var(--store-hero-accent-tint,#f5ac79))'
    );
    expect(css).toMatch(
      /@media\(max-width:767px\)\{[^}]*\[data-ogabassey-access-hero\]\{background:var\(--oa-peach\)\}/
    );
    expect(css).toContain(
      '.oa-service-slot{--oa-service-height:75px;min-height:calc(var(--oa-service-height) + 16px);padding:8px;background:color-mix(in srgb,var(--oa-red) 35%,color-mix(in srgb,var(--oa-paper) 20%,var(--store-hero-service-slot-tint,#2b1416)))'
    );
    expect(css).toContain(
      '--oa-tile-fill:color-mix(in srgb,var(--oa-paper) 96%,var(--store-hero-accent-tint,#f5ac79))'
    );
    expect(css).not.toContain('light-dark(');
  });
});
