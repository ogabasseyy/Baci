import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./blog-listing-ogabassey-lcp-hero', () => ({
  BlogListingOgabasseyLcpHero: () => <article>Root featured story</article>,
}));

const { BlogListingCommittedLcpHero } = await import(
  './blog-listing-committed-lcp-hero'
);

describe('BlogListingCommittedLcpHero', () => {
  beforeEach(() => {
    for (const style of document.querySelectorAll(
      'style[data-href="storefront-blog-listing-lcp"]'
    )) {
      style.remove();
    }
  });

  it('paints the snapshot hero for static Ogabassey tenants', async () => {
    render(
      await BlogListingCommittedLcpHero({
        params: Promise.resolve({ slug: 'ogabassey.com' }),
      })
    );

    expect(screen.getByText('Root featured story')).toBeInTheDocument();
    expect(document.querySelector('[data-blog-lcp-hero]')).not.toBeNull();
    const style = document.querySelector(
      'style[href="storefront-blog-listing-lcp"], style[data-href~="storefront-blog-listing-lcp"]'
    );
    expect(style?.textContent).toContain('.ogabassey-blog-lcp-hero__frame');
  });

  it('does not leak the Ogabassey snapshot onto other merchants', async () => {
    const hero = await BlogListingCommittedLcpHero({
      params: Promise.resolve({ slug: 'another-ogabassey-template-store' }),
    });
    expect(hero).toBeNull();
    render(hero);

    expect(screen.queryByText('Root featured story')).not.toBeInTheDocument();
    expect(
      document.querySelector(
        'style[href="storefront-blog-listing-lcp"], style[data-href~="storefront-blog-listing-lcp"]'
      )
    ).toBeNull();
  });
});
