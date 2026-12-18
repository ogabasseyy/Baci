import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

vi.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
  }: {
    children: React.ReactNode;
    href: string;
  }) => <a href={href}>{children}</a>,
}));

import {
  isCategoryUnavailable,
  resolveCategoryPaginationMetrics,
  resolveMissingCategoryPageOutcome,
  shouldRenderStaticPprMissingCategory,
} from './category-page-missing-state';

describe('category-page-missing-state', () => {
  beforeEach(() => {
    mockNotFound.mockClear();
  });

  it('enables static PPR soft-not-found only for searchParams-free static OgaBassey listing routes', () => {
    expect(
      shouldRenderStaticPprMissingCategory({
        emitStaticQuerySeoTags: true,
        slug: 'ogabassey.com',
        trustedGraphics: false,
      })
    ).toBe(true);

    expect(
      shouldRenderStaticPprMissingCategory({
        emitStaticQuerySeoTags: true,
        slug: 'ogabassey.com',
        trustedGraphics: true,
      })
    ).toBe(false);

    expect(
      shouldRenderStaticPprMissingCategory({
        emitStaticQuerySeoTags: false,
        slug: 'ogabassey.com',
        trustedGraphics: false,
      })
    ).toBe(false);

    expect(
      shouldRenderStaticPprMissingCategory({
        emitStaticQuerySeoTags: true,
        slug: 'test-store',
        trustedGraphics: false,
      })
    ).toBe(false);
  });

  it('flags inactive or empty unknown categories as unavailable while failing open on query errors and collections', () => {
    expect(
      isCategoryUnavailable({
        isCollection: false,
        isInactiveCategory: true,
        category: { id: 'cat-1' },
        products: [{ id: 'p-1' }],
      })
    ).toBe(true);

    expect(
      isCategoryUnavailable({
        isCollection: false,
        isInactiveCategory: false,
        category: null,
        products: [],
      })
    ).toBe(true);

    expect(
      isCategoryUnavailable({
        isCollection: true,
        isInactiveCategory: true,
        category: null,
        products: [],
      })
    ).toBe(false);

    expect(
      isCategoryUnavailable({
        isCollection: false,
        isInactiveCategory: false,
        category: null,
        products: [],
        productsQueryFailed: true,
      })
    ).toBe(false);

    expect(
      isCategoryUnavailable({
        isCollection: false,
        isInactiveCategory: false,
        category: null,
        products: [],
        categoryQueryFailed: true,
      })
    ).toBe(false);

    expect(
      isCategoryUnavailable({
        isCollection: false,
        isInactiveCategory: false,
        category: { id: 'cat-1' },
        products: [],
      })
    ).toBe(false);
  });

  it('computes pagination bounds and fails open when product ID count query fails', () => {
    expect(
      resolveCategoryPaginationMetrics({
        currentPage: 3,
        perPage: 20,
        productCount: 40,
        productIdsQueryFailed: false,
        productOffset: 40,
        productsArePrePaginated: false,
        productSlotCount: 40,
      })
    ).toEqual({
      pageStartIndex: 40,
      totalPages: 2,
      isOutOfRange: true,
    });

    expect(
      resolveCategoryPaginationMetrics({
        currentPage: 2,
        perPage: 20,
        productCount: 40,
        productIdsQueryFailed: false,
        productOffset: 20,
        productsArePrePaginated: true,
        productSlotCount: 20,
      })
    ).toEqual({
      pageStartIndex: 0,
      totalPages: 2,
      isOutOfRange: false,
    });

    expect(
      resolveCategoryPaginationMetrics({
        currentPage: 5,
        perPage: 20,
        productCount: 20,
        productIdsQueryFailed: true,
        productOffset: 80,
        productsArePrePaginated: false,
        productSlotCount: 20,
      })
    ).toEqual({
      pageStartIndex: 80,
      totalPages: 5,
      isOutOfRange: false,
    });
  });

  it('throws notFound() on dynamic routes and renders hoisted noindex soft-not-found UI on static PPR shells', () => {
    expect(() =>
      resolveMissingCategoryPageOutcome({
        slug: 'test-store',
        useStaticPprSoftNotFound: false,
      })
    ).toThrow('NEXT_NOT_FOUND');
    expect(mockNotFound).toHaveBeenCalledOnce();

    mockNotFound.mockClear();
    render(
      resolveMissingCategoryPageOutcome({
        slug: 'ogabassey.com',
        useStaticPprSoftNotFound: true,
      })
    );
    expect(
      screen.getByRole('heading', { name: 'Category page not found' })
    ).toBeInTheDocument();
    expect(mockNotFound).not.toHaveBeenCalled();
  });
});
