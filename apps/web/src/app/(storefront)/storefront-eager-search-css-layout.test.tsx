import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mockSearchCssImport = vi.fn();
const mockCoreCssImport = vi.fn();

vi.mock('@/app/(storefront)/storefront-search.css', () => {
  mockSearchCssImport();
  return {};
});

vi.mock('@/app/(storefront)/storefront-core.css', () => {
  mockCoreCssImport();
  return {};
});

const { StorefrontEagerSearchCssLayout } = await import(
  './storefront-eager-search-css-layout'
);

describe('StorefrontEagerSearchCssLayout', () => {
  it('statically imports core and search CSS without pulling storefront-listing.css', () => {
    expect(mockCoreCssImport).toHaveBeenCalledOnce();
    expect(mockSearchCssImport).toHaveBeenCalledOnce();

    render(
      <StorefrontEagerSearchCssLayout>
        <main>Scoped search</main>
      </StorefrontEagerSearchCssLayout>
    );

    expect(screen.getByRole('main')).toHaveTextContent('Scoped search');
  });
});
