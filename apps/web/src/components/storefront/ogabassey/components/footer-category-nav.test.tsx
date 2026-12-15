import { render, screen } from '@testing-library/react';
import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { FooterCategoryNav } from './footer-category-nav';

vi.mock('next/link', () => ({
  default: ({
    children,
    className,
    href,
    prefetch,
  }: {
    children: React.ReactNode;
    className?: string;
    href: string;
    prefetch?: boolean;
  }) => (
    <a className={className} data-prefetch={String(prefetch)} href={href}>
      {children}
    </a>
  ),
}));

describe('FooterCategoryNav', () => {
  it('renders nothing when neither categoryLinks nor navigationCategories produce links', () => {
    const { container } = render(
      <FooterCategoryNav
        basePath="/ogabassey"
        footerLinkClassName="hover:underline"
        navigationCategories={[]}
      />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('renders a semantic Shop Categories nav preferring explicit categoryLinks and falling back to navigationCategories', () => {
    const { rerender } = render(
      <FooterCategoryNav
        basePath="/ogabassey"
        categoryLinks={[
          ['Smartphones', '/smartphones'],
          ['Laptops', '/laptops'],
        ]}
        footerLinkClassName="footer-cat-link"
        navigationCategories={[{ name: 'Ignored', slug: 'ignored' }]}
      />
    );

    const nav = screen.getByRole('navigation', { name: 'Shop Categories' });
    expect(nav).toBeInTheDocument();
    const smartphonesLink = screen.getByRole('link', { name: 'Smartphones' });
    expect(smartphonesLink).toHaveAttribute('href', '/ogabassey/smartphones');
    expect(smartphonesLink).toHaveAttribute('data-prefetch', 'false');
    expect(smartphonesLink).toHaveClass('footer-cat-link');
    expect(
      screen.queryByRole('link', { name: 'Ignored' })
    ).not.toBeInTheDocument();

    rerender(
      <FooterCategoryNav
        basePath=""
        footerLinkClassName="footer-cat-link"
        navigationCategories={[{ name: 'Gaming', slug: 'gaming' }]}
      />
    );

    expect(screen.getByRole('link', { name: 'Gaming' })).toHaveAttribute(
      'href',
      '/gaming'
    );
  });
});
