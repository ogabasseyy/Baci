import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CategoryListingFilteredMarker } from './category-listing-filtered-marker';

describe('CategoryListingFilteredMarker', () => {
  it('returns null for unfiltered page-1 static Ogabassey queries', async () => {
    expect(
      await CategoryListingFilteredMarker({
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'smartphones',
        }),
        searchParams: Promise.resolve({}),
      })
    ).toBeNull();
  });

  it('streams a hidden filtered marker when paginated or graphics-filtered', async () => {
    const paginatedMarker = await CategoryListingFilteredMarker({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'smartphones',
      }),
      searchParams: Promise.resolve({ page: '2' }),
    });
    const { container, unmount } = render(paginatedMarker);
    expect(
      container.querySelector('[data-category-listing-filtered]')
    ).toBeInTheDocument();
    unmount();

    const filteredMarker = await CategoryListingFilteredMarker({
      params: Promise.resolve({
        slug: 'ogabassey',
        category: 'laptops',
      }),
      searchParams: Promise.resolve({ graphics: 'rtx-4060' }),
    });
    const { container: filteredContainer } = render(filteredMarker);
    expect(
      filteredContainer.querySelector('[data-category-listing-filtered]')
    ).toBeInTheDocument();
  });

  it('returns null for non-static tenants', async () => {
    expect(
      await CategoryListingFilteredMarker({
        params: Promise.resolve({
          slug: 'demo-store',
          category: 'smartphones',
        }),
        searchParams: Promise.resolve({ page: '2' }),
      })
    ).toBeNull();
  });
});
