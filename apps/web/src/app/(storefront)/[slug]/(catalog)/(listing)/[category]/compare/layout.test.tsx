import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CategoryCompareHubLcpLayout from './layout';

describe('CategoryCompareHubLcpLayout', () => {
  it('injects the authority hub LCP style slice alongside route content', () => {
    render(
      <CategoryCompareHubLcpLayout>
        <main>Compare hub</main>
      </CategoryCompareHubLcpLayout>
    );

    expect(screen.getByRole('main')).toHaveTextContent('Compare hub');
    const style = document.querySelector(
      'style[href="storefront-authority-hub-lcp"], style[data-href~="storefront-authority-hub-lcp"]'
    );
    expect(style?.textContent).toContain('[data-cwv-lcp-copy="authority-hub"]');
  });
});
