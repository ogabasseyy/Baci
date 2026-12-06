import { describe, expect, it } from 'vitest';
import type { Product } from '../types';
import { resolveCategoryLeadMediaState } from './resolve-category-lead-media-state';

function makeProduct(image = 'https://cdn.ogabassey.com/phone.avif'): Product {
  return {
    id: '1',
    name: 'Phone',
    slug: 'phone',
    description: '',
    price: '₦100',
    rawPrice: 100,
    image,
    condition: 'New',
  } as Product;
}

describe('resolveCategoryLeadMediaState', () => {
  it('disables grid priority and preload when the featured carousel is shown', () => {
    expect(
      resolveCategoryLeadMediaState({
        categorySlug: 'smartphones',
        products: [makeProduct()],
        productsArePrePaginated: true,
        currentPage: 1,
        currentPageNumber: 1,
        prioritizeFirstRowImages: true,
        viewMode: 'grid',
      })
    ).toEqual({
      showFeaturedCarousel: true,
      prioritizeGridFirstRow: false,
      preloadGridFirstCard: false,
    });
  });

  it('enables first-card grid preload on initial grid render when carousel is hidden', () => {
    expect(
      resolveCategoryLeadMediaState({
        categorySlug: 'best-sellers',
        products: [makeProduct()],
        productsArePrePaginated: true,
        currentPage: 1,
        currentPageNumber: 1,
        prioritizeFirstRowImages: true,
        viewMode: 'grid',
      })
    ).toEqual({
      showFeaturedCarousel: false,
      prioritizeGridFirstRow: true,
      preloadGridFirstCard: true,
    });
  });

  it('suppresses second grid preload after switching to list view', () => {
    expect(
      resolveCategoryLeadMediaState({
        categorySlug: 'best-sellers',
        products: [makeProduct()],
        productsArePrePaginated: true,
        currentPage: 1,
        currentPageNumber: 1,
        prioritizeFirstRowImages: true,
        viewMode: 'list',
      })
    ).toEqual({
      showFeaturedCarousel: false,
      prioritizeGridFirstRow: true,
      preloadGridFirstCard: false,
    });
  });

  it('keeps grid preload on server-paginated page 2+ while suppressing client-paginated page 2+ extra preloads', () => {
    expect(
      resolveCategoryLeadMediaState({
        categorySlug: 'smartphones',
        products: [makeProduct()],
        productsArePrePaginated: true,
        currentPage: 2,
        currentPageNumber: 2,
        prioritizeFirstRowImages: true,
        viewMode: 'grid',
      })
    ).toEqual({
      showFeaturedCarousel: false,
      prioritizeGridFirstRow: true,
      preloadGridFirstCard: true,
    });

    expect(
      resolveCategoryLeadMediaState({
        categorySlug: 'best-sellers',
        products: [makeProduct()],
        productsArePrePaginated: false,
        currentPage: 1,
        currentPageNumber: 2,
        prioritizeFirstRowImages: true,
        viewMode: 'grid',
      })
    ).toEqual({
      showFeaturedCarousel: false,
      prioritizeGridFirstRow: true,
      preloadGridFirstCard: false,
    });
  });
});
