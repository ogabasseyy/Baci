import { fireEvent, render, screen } from '@testing-library/react';
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  LabelHTMLAttributes,
  ReactNode,
} from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartItem } from '@/hooks/cart';
import type { Product } from '@/lib/products';
import ProductDetailClient from './product-detail-client';

const mockAddToCart = vi.fn();
const mockToast = vi.fn();
const mockUseCart =
  vi.fn<
    () => {
      addToCart: typeof mockAddToCart;
      awaitingTenantBinding?: boolean;
      cart: CartItem[];
      setMerchantSlug: () => void;
      updateQuantity: () => void;
    }
  >();

vi.mock('next/dynamic', () => ({
  default: () => () => null,
}));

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
  DeferredStickyAddToCart: () => null,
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

vi.mock('@/components/ui/input', () => ({
  Input: (props: InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
}));

vi.mock('@/components/ui/label', () => ({
  Label: ({ children, ...props }: LabelHTMLAttributes<HTMLLabelElement>) => (
    <span {...props}>{children}</span>
  ),
}));

vi.mock('@/hooks/cart', () => ({
  useCart: () => mockUseCart(),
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
  useRecentlyViewed: () => ({
    addToRecentlyViewed: vi.fn(),
  }),
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({
    toast: mockToast,
  }),
}));

vi.mock('@/lib/event-tracking', () => ({
  trackEvent: {
    addToCart: vi.fn(),
    productView: vi.fn(),
  },
}));

const product: Product = {
  id: 'product-1',
  name: 'iPad 11th Gen',
  description: 'Tablet',
  status: 'active',
  price: 550000,
  manage_stock: true,
  stock: 10,
  image: '/ipad.jpg',
  imageLarge: '/ipad.jpg',
  imageHint: 'ipad',
  brand: 'Apple',
  gtin: '',
  mpn: '',
  slug: 'ipad-11th-gen',
  condition: 'new',
  category: 'Tablets',
  category_slug: 'tablets',
};

describe('ProductDetailClient tenant binding gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAddToCart.mockReturnValue('applied');
  });

  it('keeps Add to Cart resolving until awaitingTenantBinding settles, then permits adding', () => {
    mockUseCart.mockReturnValue({
      addToCart: mockAddToCart,
      awaitingTenantBinding: true,
      cart: [],
      setMerchantSlug: vi.fn(),
      updateQuantity: vi.fn(),
    });

    const { rerender } = render(<ProductDetailClient product={product} />);

    const pendingButton = screen.getByRole('button', { name: 'Add to Cart' });
    expect(pendingButton).toBeDisabled();
    expect(pendingButton).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Preparing your cart...'
    );
    expect(mockAddToCart).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();

    mockUseCart.mockReturnValue({
      addToCart: mockAddToCart,
      awaitingTenantBinding: false,
      cart: [],
      setMerchantSlug: vi.fn(),
      updateQuantity: vi.fn(),
    });
    rerender(<ProductDetailClient product={product} />);

    const readyButton = screen.getByRole('button', { name: 'Add to Cart' });
    expect(readyButton).not.toBeDisabled();
    expect(readyButton).not.toHaveAttribute('aria-busy');
    fireEvent.click(readyButton);

    expect(mockAddToCart).toHaveBeenCalledWith(product, 1, undefined);
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Added to cart!' })
    );
  });
});
