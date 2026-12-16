import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetCachedMerchant = vi.fn();
const mockGetCachedMerchantByDomain = vi.fn();
const mockGetCachedCategoryPageData = vi.fn();
const mockRecentCarousel = vi.fn();

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
  }: {
    children: React.ReactNode;
    href: string;
  }) => <a href={href}>{children}</a>,
}));

vi.mock('@/lib/cached-data', () => ({
  getCachedMerchant: (...args: unknown[]) => mockGetCachedMerchant(...args),
  getCachedMerchantByDomain: (...args: unknown[]) =>
    mockGetCachedMerchantByDomain(...args),
  getCachedCategoryPageData: (...args: unknown[]) =>
    mockGetCachedCategoryPageData(...args),
}));

vi.mock('@/lib/routes', () => ({ asRoute: (p: string) => p }));

vi.mock(
  '@/components/storefront/ogabassey/components/CategoryRecentCarousel',
  () => ({
    CategoryRecentCarousel: (props: unknown) => {
      mockRecentCarousel(props);
      return <section aria-label="Just in: Smartphones" />;
    },
  })
);

const {
  CategoryCommittedHeaderHero,
  CategoryListingFilteredMarker,
  CategoryListingStreamFallback,
} = await import('./category-committed-header-hero');

const ogabasseyMerchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  country: 'NG',
  payout_currency: 'NGN',
  is_published: true,
};

const categoryData = {
  isCollection: false,
  isInactiveCategory: false,
  category: {
    id: 'cat-1',
    name: 'Smartphones',
    slug: 'smartphones',
    image_url: null,
  },
  products: [
    {
      id: 'prod-1',
      name: 'Itel IT5033',
      slug: 'itel-it5033',
      price: 25000,
      stock: 5,
      images: ['https://cdn.ogabassey.com/itel-it5033.jpg'],
    },
  ],
};

describe('CategoryCommittedHeaderHero', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCachedMerchant.mockResolvedValue(ogabasseyMerchant);
    mockGetCachedMerchantByDomain.mockResolvedValue(ogabasseyMerchant);
    mockGetCachedCategoryPageData.mockResolvedValue(categoryData);
  });

  it('commits the category H1 and lead carousel outside Suspense without duplicating preload', async () => {
    const ui = await CategoryCommittedHeaderHero({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'smartphones',
      }),
    });

    const { container } = render(ui);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Smartphones' })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute(
      'href',
      '/'
    );
    expect(
      container.querySelector('[data-category-committed-hero]')
    ).toBeInTheDocument();
    expect(mockRecentCarousel).toHaveBeenCalledWith(
      expect.objectContaining({
        basePath: '',
        disableAdWhenSelectorPresent: '[data-category-listing-filtered]',
        preloadLeadImage: false,
        prioritizeLeadImage: true,
      })
    );
  });

  it('passes path basePath for non-domain static ogabassey slug', async () => {
    const ui = await CategoryCommittedHeaderHero({
      params: Promise.resolve({
        slug: 'ogabassey',
        category: 'smartphones',
      }),
    });

    render(ui);

    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute(
      'href',
      '/ogabassey'
    );
    expect(mockRecentCarousel).toHaveBeenCalledWith(
      expect.objectContaining({ basePath: '/ogabassey' })
    );
  });

  it('returns null for non-static tenants, collections, or secondary headings', async () => {
    expect(
      await CategoryCommittedHeaderHero({
        params: Promise.resolve({
          slug: 'demo-store',
          category: 'smartphones',
        }),
      })
    ).toBeNull();

    expect(
      await CategoryCommittedHeaderHero({
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'smartphones',
        }),
        titleHeading: 'h2',
      })
    ).toBeNull();

    mockGetCachedCategoryPageData.mockResolvedValueOnce({
      ...categoryData,
      isCollection: true,
    });
    expect(
      await CategoryCommittedHeaderHero({
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'smartphones',
        }),
      })
    ).toBeNull();
  });

  it('streams filtered marker only when static tenant query is paginated or filtered', async () => {
    expect(
      await CategoryListingFilteredMarker({
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'smartphones',
        }),
        searchParams: Promise.resolve({}),
      })
    ).toBeNull();

    const marker = await CategoryListingFilteredMarker({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'smartphones',
      }),
      searchParams: Promise.resolve({ page: '2' }),
    });
    const { container } = render(marker);
    expect(
      container.querySelector('[data-category-listing-filtered]')
    ).toBeInTheDocument();
  });

  it('renders a compact status fallback without a full-screen grid skeleton', () => {
    render(<CategoryListingStreamFallback />);

    expect(
      screen.getByRole('status', { name: 'Loading product listing' })
    ).toHaveTextContent('Loading product listing');
  });
});
