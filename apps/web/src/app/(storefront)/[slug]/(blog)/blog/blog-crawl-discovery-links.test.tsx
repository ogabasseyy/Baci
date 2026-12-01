import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({
    children,
    prefetch,
    ...props
  }: {
    children: ReactNode;
    href: string;
    prefetch?: boolean;
  }) => (
    <a data-prefetch={String(prefetch)} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/lib/routes', () => ({ asRoute: (value: string) => value }));

import { BlogCrawlDiscoveryLinks } from './blog-crawl-discovery-links';

describe('BlogCrawlDiscoveryLinks', () => {
  it('renders a bounded set of direct crawl discovery anchors without prefetching them', () => {
    render(
      <BlogCrawlDiscoveryLinks
        buildHref={(page) => (page > 1 ? `/blog?page=${page}` : '/blog')}
        label="Browse blog archive pages"
        pageLabel="Blog page"
        currentPage={1}
        totalPages={36}
      />
    );

    expect(screen.getByText('Browse blog archive pages')).toBeInTheDocument();
    const links = screen.getAllByRole('link');
    expect(links.length).toBeLessThanOrEqual(12);
    expect(screen.getByRole('link', { name: 'Blog page 1' })).toHaveAttribute(
      'href',
      '/blog'
    );
    const page20 = screen.getByRole('link', { name: 'Blog page 20' });
    expect(page20).toHaveAttribute('href', '/blog?page=20');
    expect(page20).not.toHaveAttribute('data-prefetch');
    expect(screen.getByRole('link', { name: 'Blog page 36' })).toHaveAttribute(
      'href',
      '/blog?page=36'
    );
    expect(
      screen.queryByRole('link', { name: 'Blog page 14' })
    ).not.toBeInTheDocument();
  });

  it('bounds deep 66-page archives to edge and milestone links', () => {
    render(
      <BlogCrawlDiscoveryLinks
        buildHref={(page) => (page > 1 ? `/blog?page=${page}` : '/blog')}
        label="Browse blog archive pages"
        pageLabel="Blog page"
        currentPage={1}
        totalPages={66}
      />
    );

    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Blog page 1',
      'Blog page 2',
      'Blog page 10',
      'Blog page 20',
      'Blog page 30',
      'Blog page 40',
      'Blog page 50',
      'Blog page 60',
      'Blog page 65',
      'Blog page 66',
    ]);
  });

  it('includes a nearby window around the current page and preserves upper milestones within the 12-link cap', () => {
    render(
      <BlogCrawlDiscoveryLinks
        buildHref={(page) => (page > 1 ? `/blog?page=${page}` : '/blog')}
        label="Browse blog archive pages"
        pageLabel="Blog page"
        currentPage={33}
        totalPages={66}
      />
    );

    const links = screen.getAllByRole('link');
    expect(links.length).toBeLessThanOrEqual(12);
    for (const expectedPage of [1, 2, 15, 30, 32, 33, 34, 45, 60, 65, 66]) {
      expect(
        screen.getByRole('link', { name: `Blog page ${expectedPage}` })
      ).toBeInTheDocument();
    }
  });

  it('scales jump intervals across very deep archives without exceeding 12 links', () => {
    render(
      <BlogCrawlDiscoveryLinks
        buildHref={(page) => (page > 1 ? `/blog?page=${page}` : '/blog')}
        label="Browse blog archive pages"
        pageLabel="Blog page"
        currentPage={1}
        totalPages={200}
      />
    );

    const links = screen.getAllByRole('link');
    expect(links.length).toBeLessThanOrEqual(12);
    expect(
      screen.getByRole('link', { name: 'Blog page 1' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Blog page 175' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Blog page 200' })
    ).toBeInTheDocument();
  });

  it('renders all pages when totalPages is within the 12-page threshold', () => {
    render(
      <BlogCrawlDiscoveryLinks
        buildHref={(page) => (page > 1 ? `/blog?page=${page}` : '/blog')}
        label="Browse blog archive pages"
        pageLabel="Blog page"
        currentPage={1}
        totalPages={8}
      />
    );

    expect(screen.getAllByRole('link')).toHaveLength(8);
  });

  it('renders nothing for single-page archives', () => {
    const { container } = render(
      <BlogCrawlDiscoveryLinks
        buildHref={(page) => `/blog?page=${page}`}
        label="Browse blog archive pages"
        pageLabel="Blog page"
        currentPage={1}
        totalPages={1}
      />
    );

    expect(container).toBeEmptyDOMElement();
  });
});
