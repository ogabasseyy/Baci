import { render, screen } from '@testing-library/react';
import { use } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const imports = vi.hoisted(() => ({ core: vi.fn(), blog: vi.fn() }));
vi.mock('@/app/(storefront)/storefront-core.css', () => {
  imports.core();
  return {};
});
vi.mock('@/app/(storefront)/storefront-blog.css', () => {
  imports.blog();
  return {};
});

import Layout, { unstable_instant } from './layout';

describe('blog initial styles', () => {
  it('contains a route that suspends before producing its page content', () => {
    const requestData = new Promise<string>(() => {});
    function ColdRoute() {
      return <main>{use(requestData)}</main>;
    }

    expect(() =>
      renderToString(
        <Layout>
          <ColdRoute />
        </Layout>
      )
    ).not.toThrow();
  });

  it('loads chrome and listing styles before rendering or user input', () => {
    expect(imports.core).toHaveBeenCalledOnce();
    expect(imports.blog).toHaveBeenCalledOnce();
    render(
      <Layout>
        <main>Blog content</main>
      </Layout>
    );
    expect(screen.getByRole('main')).toHaveTextContent('Blog content');
    expect(
      document.querySelector(
        'style[href="storefront-blog-listing-lcp"], style[data-href~="storefront-blog-listing-lcp"]'
      )
    ).toBeNull();
  });
  it('preserves static-shell validation configuration', () => {
    expect(unstable_instant).toBe(false);
  });
});
