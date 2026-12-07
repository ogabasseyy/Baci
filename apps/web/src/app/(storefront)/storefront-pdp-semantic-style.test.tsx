import { render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StorefrontPdpSemanticStyle } from './storefront-pdp-semantic-style';

describe('StorefrontPdpSemanticStyle', () => {
  it('renders compacted high-precedence PDP semantic CSS', () => {
    const html = renderToStaticMarkup(<StorefrontPdpSemanticStyle />);
    expect(html).toContain('data-precedence="high"');
    expect(html).toContain('data-href="storefront-pdp-semantic"');
    expect(html).toContain('.ogabassey-pdp-details-region');
    expect(html).toContain('[data-ogabassey-pdp-server-details]');
    expect(html).not.toContain('\n  ');

    render(<StorefrontPdpSemanticStyle />);
    const hoistedStyle = document.head.querySelector(
      'style[data-href="storefront-pdp-semantic"]'
    );
    expect(hoistedStyle).not.toBeNull();
  });
});
