import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({
    children,
    prefetch: _prefetch,
    ...props
  }: {
    children: ReactNode;
    href: string;
    prefetch?: boolean;
  }) => <a {...props}>{children}</a>,
}));
vi.mock('next/navigation', () => ({
  useParams: vi.fn(() => ({ slug: 'test', category: 'electronics' })),
  useRouter: vi.fn(() => ({ push: vi.fn(), back: vi.fn() })),
}));
vi.mock('@/hooks/cart', () => ({
  useCart: vi.fn(() => ({ items: [], addToCart: vi.fn(), totalItems: 0 })),
}));
vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: vi.fn(() => ({
    merchant: { id: 'm-1', slug: 'test', business_name: 'Test Store' },
    basePath: '/test-store',
  })),
}));
vi.mock('@/lib/routes', () => ({ asRoute: vi.fn((p: string) => p) }));
vi.mock('../components/AdUnit', () => ({ AdUnit: () => null }));
vi.mock('../components/CategoryRecentCarousel', () => ({
  CategoryRecentCarousel: () => null,
}));
vi.mock('../components/CategoryFiltersSidebar', () => ({
  CategoryFiltersSidebar: () => null,
}));
vi.mock('../components/ProductCard', () => ({ ProductCard: () => null }));

import { CategoryPage } from './category-page';

describe('CategoryPage externalized hero and hub flags', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/test-store/electronics');
  });

  it('omits the toolbar hero header and page bottom padding when externalized', () => {
    const { container } = render(
      <CategoryPage hasExternalHubSections hideCommittedHero products={[]} />
    );

    expect(
      screen.queryByRole('heading', { name: 'Electronics' })
    ).not.toBeInTheDocument();
    expect(screen.getByText('0 results found')).toBeInTheDocument();
    expect(container.firstChild).not.toHaveClass('pb-20', 'pt-4');
  });
});
