import { render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CompareRouteStyles } from './compare-route-styles';

describe('CompareRouteStyles', () => {
  it('renders the high-precedence comparison stylesheet with merchant token rules', () => {
    const html = renderToStaticMarkup(<CompareRouteStyles />);
    expect(html).toContain('data-precedence="high"');
    expect(html).toContain('data-href="storefront-comparison-editorial"');
    expect(html).toContain('.compare-route{');
    expect(html).toContain('var(--store-background,#fff)');
    expect(html).toContain('var(--store-primary,#d62027)');
    expect(html).toContain('@media(max-width:639px)');

    render(<CompareRouteStyles />);
    const hoistedStyle = document.head.querySelector(
      'style[data-href="storefront-comparison-editorial"]'
    );
    expect(hoistedStyle).not.toBeNull();
  });
});
