import { render, screen } from '@testing-library/react';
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
  it('loads chrome and listing styles before rendering or user input', async () => {
    expect(imports.core).toHaveBeenCalledOnce();
    expect(imports.blog).toHaveBeenCalledOnce();
    render(
      await Layout({
        params: Promise.resolve({ slug: 'ogabassey' }),
        children: <main>Blog content</main>,
      })
    );
    expect(screen.getByRole('main')).toHaveTextContent('Blog content');
    expect(
      screen.getByRole('main').closest('.storefront-variant-ogabassey')
    ).toHaveClass('storefront-mode-system');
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
