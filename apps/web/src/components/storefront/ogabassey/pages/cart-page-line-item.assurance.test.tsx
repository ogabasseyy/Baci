import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CartItem } from '@/hooks/cart';
import { CartPageLineItem } from './cart-page-line-item';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  } & Record<string, unknown>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({
    alt,
    fill: _fill,
    ...props
  }: React.ImgHTMLAttributes<HTMLImageElement> & { fill?: boolean }) => (
    <img alt={alt} {...props} />
  ),
}));

vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: ({
    alt,
    fill: _fill,
    preload,
    ...props
  }: React.ImgHTMLAttributes<HTMLImageElement> & {
    fill?: boolean;
    preload?: boolean;
  }) => (
    <img
      alt={alt}
      data-preload={preload ? 'true' : undefined}
      {...props}
    />
  ),
}));

const cartItem = {
  id: 'p1',
  cartItemId: 'ci-1',
  name: 'Test Gadget',
  description: 'A test gadget.',
  status: 'active',
  price: 25000,
  manage_stock: true,
  stock: 8,
  quantity: 2,
  image: '/gadget.jpg',
  imageLarge: '/gadget-large.jpg',
  imageHint: 'gadget product photo',
  category: 'electronics',
  brand: 'Brand',
  gtin: '',
  mpn: '',
  condition: 'new',
  hasAssurance: true,
} satisfies CartItem;

describe('CartPageLineItem assurance opt-out eligibility', () => {
  it('preserves opt-out for already-assured accessories while hiding new opt-ins', () => {
    const props = {
      hasPriceNegotiation: true,
      merchantSlug: 'ogabassey',
      onOpenItemNegotiation: vi.fn(),
      onRemove: vi.fn(),
      onToggleAssurance: vi.fn(),
      onUpdateQuantity: vi.fn(),
      productHref: '/test-store/electronics/test-gadget',
      shippingInsuranceEnabled: true,
    };

    render(
      <CartPageLineItem
        {...props}
        item={{
          ...cartItem,
          name: 'MagSafe Case',
          category: 'Accessories',
          price: 150000,
          hasAssurance: true,
        }}
      />
    );
    expect(screen.getByRole('checkbox')).toBeChecked();

    render(
      <CartPageLineItem
        {...props}
        item={{
          ...cartItem,
          cartItemId: 'ci-acc-off',
          name: 'MagSafe Case',
          category: 'Accessories',
          price: 150000,
          hasAssurance: false,
        }}
      />
    );
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  });
});
