import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SearchPageNoResultsPanel } from './search-page-no-results-panel';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch: _prefetch,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    prefetch?: boolean;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('SearchPageNoResultsPanel', () => {
  it('names the submitted query with multi-tenant defaults and recovery links', () => {
    render(
      <SearchPageNoResultsPanel
        allProductsHref="/acme/products"
        contactHref="/acme/contact"
        merchantName="Acme Gadgets"
        searchQuery="iphon"
      />
    );

    expect(
      screen.getByRole('heading', {
        name: /we couldn't find “iphon” right now/i,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/browse all products from Acme Gadgets/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/Ogabassey/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /view all products/i })
    ).toHaveAttribute('href', '/acme/products');
    expect(
      screen.getByRole('link', { name: /contact support/i })
    ).toHaveAttribute('href', '/acme/contact');
  });

  it('uses Ogabassey sourcing and swap copy for the ogabassey tenant', () => {
    render(
      <SearchPageNoResultsPanel
        allProductsHref="/ogabassey/products"
        contactHref="/ogabassey/contact"
        merchantSlug="ogabassey"
        searchQuery="Pixel 10"
      />
    );

    expect(
      screen.getByRole('heading', {
        name: /we didn't spot “Pixel 10” in stock right now/i,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/sourcing request.*Ogabassey Swap/i)
    ).toBeInTheDocument();
  });

  it('supports custom heading and body overrides with query interpolation', () => {
    render(
      <SearchPageNoResultsPanel
        allProductsHref="/shop/products"
        body="Tell us if you need {query} sourced."
        contactHref="/shop/contact"
        heading="Nothing matched “{query}”"
        merchantSlug="shop"
        searchQuery="MacBook M5"
      />
    );

    expect(
      screen.getByRole('heading', { name: 'Nothing matched “MacBook M5”' })
    ).toBeInTheDocument();
    expect(
      screen.getByText('Tell us if you need MacBook M5 sourced.')
    ).toBeInTheDocument();
  });

  it('offers intake for a searchable query without refinements', () => {
    render(
      <SearchPageNoResultsPanel
        allProductsHref="/ogabassey/products"
        contactHref="/ogabassey/contact"
        searchQuery="iphon"
        merchantSlug="ogabassey"
      />
    );

    expect(
      screen.getByRole('button', { name: /request this product/i })
    ).toBeInTheDocument();
  });

  it('hides intake when the query normalizes to no catalog term', () => {
    render(
      <SearchPageNoResultsPanel
        allProductsHref="/ogabassey/products"
        contactHref="/ogabassey/contact"
        searchQuery="!!"
        merchantSlug="ogabassey"
      />
    );

    expect(screen.getByText(/“!!”/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /request this product/i })
    ).not.toBeInTheDocument();
  });

  it.each([
    'a',
    'a'.repeat(121),
  ])('hides intake for queries outside the intake schema bounds (%s)', (searchQuery) => {
    render(
      <SearchPageNoResultsPanel
        allProductsHref="/ogabassey/products"
        contactHref="/ogabassey/contact"
        searchQuery={searchQuery}
        merchantSlug="ogabassey"
      />
    );

    expect(
      screen.queryByRole('button', { name: /request this product/i })
    ).not.toBeInTheDocument();
  });

  it('shows intake at the 120-character schema bound', () => {
    render(
      <SearchPageNoResultsPanel
        allProductsHref="/ogabassey/products"
        contactHref="/ogabassey/contact"
        searchQuery={'a'.repeat(120)}
        merchantSlug="ogabassey"
      />
    );

    expect(
      screen.getByRole('button', { name: /request this product/i })
    ).toBeInTheDocument();
  });
});
