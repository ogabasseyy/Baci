import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch,
  }: {
    children: ReactNode;
    href: string;
    prefetch?: boolean;
  }) => (
    <a
      data-prefetch={prefetch === undefined ? undefined : String(prefetch)}
      href={href}
    >
      {children}
    </a>
  ),
}));

vi.mock('@/lib/routes', () => ({ asRoute: (p: string) => p }));

import { CategoryPageHeaderHero } from './category-page-header-hero';

describe('CategoryPageHeaderHero', () => {
  it('renders the h1 heading, breadcrumb, and optional featured slot', () => {
    render(
      <CategoryPageHeaderHero
        basePath="/ogabassey"
        displayTitle="Smartphones"
        featured={<section aria-label="Just in: Smartphones">Featured</section>}
      />
    );

    expect(
      screen.getByRole('heading', { level: 1, name: 'Smartphones' })
    ).toBeInTheDocument();
    const homeLink = screen.getByRole('link', { name: 'Home' });
    expect(homeLink).toHaveAttribute('href', '/ogabassey');
    expect(homeLink).toHaveAttribute('data-prefetch', 'false');
    expect(
      screen.getByText('Smartphones', { selector: '[aria-current="page"]' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: 'Just in: Smartphones' })
    ).toHaveTextContent('Featured');
  });

  it('uses "/" for the Home breadcrumb link on custom domains and omits empty featured content', () => {
    render(<CategoryPageHeaderHero basePath="" displayTitle="Laptops" />);

    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute(
      'href',
      '/'
    );
    expect(screen.queryByText('Featured')).not.toBeInTheDocument();
  });

  it('demotes the heading to h2 when titleHeading is h2', () => {
    render(
      <CategoryPageHeaderHero
        basePath=""
        displayTitle="Smartphones"
        titleHeading="h2"
      />
    );

    expect(
      screen.getByRole('heading', { level: 2, name: 'Smartphones' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { level: 1, name: 'Smartphones' })
    ).not.toBeInTheDocument();
  });
});
