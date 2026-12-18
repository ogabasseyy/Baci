import { render, screen } from '@testing-library/react';
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  LabelHTMLAttributes,
  ReactNode,
} from 'react';
import { describe, expect, it, vi } from 'vitest';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import type { Product } from '@/lib/products';
import ProductDetailClient from './product-detail-client';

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
vi.mock('@/components/ui/skeleton', () => ({
  Skeleton: () => null,
}));
vi.mock('@/hooks/cart', () => ({
  useCart: () => ({
    addToCart: vi.fn(),
    cart: [],
    setMerchantSlug: vi.fn(),
    updateQuantity: vi.fn(),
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

describe('ProductDetailClient SSR currency preservation', () => {
  it('formats product and compare-at prices using initialMerchant currency before shell bridge hydration', () => {
    const product: Product = {
      id: 'product-1',
      name: 'Studio Monitor',
      description: 'Reference monitor',
      status: 'active',
      price: 500,
      compare_at_price: 650,
      manage_stock: true,
      stock: 5,
      image: '/monitor.jpg',
      imageLarge: '/monitor.jpg',
      imageHint: 'monitor',
      brand: 'Acme',
      gtin: '',
      mpn: '',
      slug: 'studio-monitor',
      condition: 'new',
      category: 'Audio',
      category_slug: 'audio',
    };

    render(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        <ProductDetailClient
          initialMerchant={{
            id: 'merchant-us',
            user_id: '',
            business_name: 'US Audio',
            business_type: 'electronics',
            slug: 'us-audio',
            country: 'US',
            payout_currency: 'USD',
          }}
          initialRoutingMode="path"
          product={product}
        />
      </StorefrontMerchantProvider>
    );

    expect(screen.getByText('$500.00')).toBeInTheDocument();
    expect(screen.getByText('$650.00')).toBeInTheDocument();
  });
});
