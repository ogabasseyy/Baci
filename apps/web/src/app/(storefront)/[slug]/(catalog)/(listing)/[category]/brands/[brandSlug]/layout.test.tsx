import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import BrandAuthorityHubLcpLayout from './layout';

describe('BrandAuthorityHubLcpLayout', () => {
  it('injects the authority hub LCP style slice alongside route content', () => {
    render(
      <BrandAuthorityHubLcpLayout>
        <main>Brand hub</main>
      </BrandAuthorityHubLcpLayout>
    );

    expect(screen.getByRole('main')).toHaveTextContent('Brand hub');
    const style = document.querySelector(
      'style[href="storefront-authority-hub-lcp"], style[data-href~="storefront-authority-hub-lcp"]'
    );
    expect(style?.textContent).toContain('[data-cwv-lcp-copy="authority-hub"]');
  });
});
