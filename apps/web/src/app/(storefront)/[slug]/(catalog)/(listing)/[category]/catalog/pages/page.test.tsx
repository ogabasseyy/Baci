import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import CategoryPaginationPage, { generateMetadata } from './page';

const { content, metadata } = vi.hoisted(() => ({
  content: vi.fn((_props: unknown) => <p>Page results</p>),
  metadata: vi.fn(() => ({
    alternates: { canonical: 'https://ogabassey.com/accessories?page=8' },
  })),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('@/app/(storefront)/[slug]/storefront-loading-ui', () => ({
  CatalogListingLoading: () => null,
}));
vi.mock('@/app/(storefront)/storefront-route-appearance', () => ({
  StorefrontRouteAppearance: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock('../../category-page-content', () => ({
  CategoryPageContent: content,
}));
vi.mock('../../resolve-category-page-metadata', () => ({
  resolveCategoryPageMetadata: metadata,
}));

beforeEach(() => {
  vi.clearAllMocks();
});

it('renders the requested page with one metadata owner and no static canonical injection', async () => {
  const props = {
    params: Promise.resolve({ slug: 'ogabassey.com', category: 'accessories' }),
    searchParams: Promise.resolve({ page: '8' }),
  };
  await expect(generateMetadata(props)).resolves.toMatchObject({
    alternates: { canonical: 'https://ogabassey.com/accessories?page=8' },
  });
  expect(metadata).toHaveBeenCalledWith({ ...props, paginatedRoute: true });
  const shell = CategoryPaginationPage(props);
  const child = (
    shell as {
      props: {
        children: {
          type: (props: unknown) => Promise<React.ReactElement>;
          props: unknown;
        };
      };
    }
  ).props.children;
  render(await child.type(child.props));
  expect(await screen.findByText('Page results')).toBeTruthy();
  expect(content.mock.calls.at(-1)?.[0]).toEqual(props);
});

it.each([
  { slug: 'other', category: 'accessories', page: '8' },
  { slug: 'ogabassey', category: 'blog', page: '8' },
  { slug: 'ogabassey', category: 'laptops', page: '1' },
  { slug: 'ogabassey', category: 'laptops', page: 'no' },
  { slug: 'ogabassey', category: 'accessories', page: ['2', '3'] },
  { slug: 'ogabassey', category: 'accessories', page: '99999999999999999999' },
])('rejects unsupported listing $slug/$category page $page before metadata lookup', async ({
  slug,
  category,
  page,
}) => {
  await expect(
    generateMetadata({
      params: Promise.resolve({ slug, category }),
      searchParams: Promise.resolve({ page }),
    })
  ).rejects.toThrow('NEXT_NOT_FOUND');
  expect(metadata).not.toHaveBeenCalled();
});
