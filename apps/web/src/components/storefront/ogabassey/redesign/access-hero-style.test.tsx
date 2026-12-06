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
});
