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
    expect(html).toMatch(
      /\[data-ogabassey-pdp-deferred-detail-client\]\s*\{\s*display:\s*flow-root/
    );
    expect(html).toMatch(
      /\[data-ogabassey-pdp-deferred-rails\]\s*>\s*div\s*>\s*section\s*\{\s*min-block-size:\s*34rem/
    );
    expect(html).toMatch(
      /@media screen\s*\{\s*\[data-ogabassey-pdp-server-spec-grid\],\s*\.ogabassey-pdp-semantic-sections\s*\{[^}]*content-visibility:\s*auto/
    );
    expect(html).toMatch(/contain-intrinsic-block-size:\s*auto /);
    expect(html).not.toContain('\n  ');

    render(<StorefrontPdpSemanticStyle />);
    const hoistedStyle = document.head.querySelector(
      'style[data-href="storefront-pdp-semantic"]'
    );
    expect(hoistedStyle).not.toBeNull();
  });
});
