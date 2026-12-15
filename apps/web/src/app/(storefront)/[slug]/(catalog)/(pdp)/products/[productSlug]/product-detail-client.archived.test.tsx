import { render, screen } from '@testing-library/react';
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  LabelHTMLAttributes,
  ReactNode,
} from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '@/lib/products';
import ProductDetailClient from './product-detail-client';

const mockStickyAddToCart = vi.fn((_props: unknown) => null);

vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    <div data-alt={alt} data-src={src} />
  ),
}));
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/storefront/breadcrumbs', () => ({
  Breadcrumbs: () => null,
}));
vi.mock('@/components/storefront/deferred-sticky-add-to-cart', () => ({
  DeferredStickyAddToCart: (props: unknown) => {
    mockStickyAddToCart(props);
    return null;
  },
}));
vi.mock('@/components/themed', () => ({
  ThemedBadge: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ThemedButton: ({
    children,
    colorRole: _colorRole,
    ...props
  }: ButtonHTMLAttributes<HTMLButtonElement> & { colorRole?: string }) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
}));
vi.mock('@/components/ui/alert', () => ({
  Alert: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  AlertDescription: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock('@/components/ui/input', () => ({
  Input: (props: InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
}));
vi.mock('@/components/ui/label', () => ({
  Label: ({ children, ...props }: LabelHTMLAttributes<HTMLLabelElement>) => (
    <span {...props}>{children}</span>
  ),
}));
vi.mock('@/components/ui/skeleton', () => ({ Skeleton: () => null }));
vi.mock('@/hooks/cart', () => ({
  useCart: () => ({
    addToCart: vi.fn(),
    cart: [],
    setMerchantSlug: vi.fn(),
    updateQuantity: vi.fn(),
  }),
}));
vi.mock('@/hooks/use-currency', () => ({
  useCurrency: () => ({
    currencyCode: 'NGN',
    formatCurrency: (amount: number) => `₦${amount}`,
  }),
}));
vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchant: () => ({
    basePath: '',
    merchant: { id: 'merchant-1', slug: 'teststore' },
  }),
}));
vi.mock('@/hooks/use-recently-viewed', () => ({
  useRecentlyViewed: () => ({ addToRecentlyViewed: vi.fn() }),
}));
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));
vi.mock('@/lib/event-tracking', () => ({
  trackEvent: { addToCart: vi.fn(), productView: vi.fn() },
}));

const archivedProduct: Product = {
  id: 'product-archived-1',
  name: 'Archived iPad Air',
  description: 'Discontinued tablet retained as an unavailable 200 OK PDP',
  status: 'archived',
  price: 550000,
  manage_stock: false,
  stock: 10,
  image: '/ipad-air.jpg',
  imageLarge: '/ipad-air.jpg',
  imageHint: 'ipad',
  brand: 'Apple',
  gtin: '',
  mpn: '',
  slug: 'archived-ipad-air',
  condition: 'new',
  category: 'Tablets',
  category_slug: 'tablets',
};

describe('ProductDetailClient — standalone archived PDP recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders product details and gallery while forcing out-of-stock state and disabling purchase controls', () => {
    render(<ProductDetailClient product={archivedProduct} />);

    expect(
      screen.getByRole('heading', { name: 'Archived iPad Air' })
    ).toBeInTheDocument();
    expect(screen.getByText('₦550000')).toBeInTheDocument();
    expect(screen.getByText(/Out of Stock/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Out of Stock|Add to Cart/i })
    ).toBeDisabled();
    expect(mockStickyAddToCart).toHaveBeenCalledWith(
      expect.objectContaining({
        selectedStock: 0,
        purchaseDisabled: true,
      })
    );
  });
});
