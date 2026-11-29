import { fireEvent, render, screen } from '@testing-library/react';
import type { ButtonHTMLAttributes } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '@/lib/products';
import { StickyAddToCart } from './sticky-add-to-cart';

const mockAddToCart = vi.fn();
const mockToast = vi.fn();
const mockUseCart = vi.fn();

vi.mock('@/components/themed', () => ({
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

vi.mock('@/components/ui/quantity-button', () => ({
  QuantityButton: ({
    disabled,
    onClick,
    type,
  }: {
    disabled?: boolean;
    onClick: () => void;
    type: 'minus' | 'plus';
  }) => (
    <button type="button" disabled={disabled} onClick={onClick}>
      {type}
    </button>
  ),
}));

vi.mock('@/hooks/use-cart', () => ({
  useCart: () => mockUseCart(),
}));

vi.mock('@/hooks/use-currency', () => ({
  useCurrency: () => ({
    formatCurrency: (amount: number) => `₦${amount}`,
  }),
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({
    toast: mockToast,
  }),
}));

const product: Product = {
  id: 'product-1',
  name: 'iPhone 13 Pro',
  description: 'Phone',
  status: 'active',
  price: 550000,
  manage_stock: true,
  stock: 10,
  image: '/iphone.jpg',
  imageLarge: '/iphone.jpg',
  imageHint: 'iphone',
  brand: 'Apple',
  gtin: '',
  mpn: '',
  slug: 'iphone-13-pro',
  condition: 'new',
};

describe('StickyAddToCart tenant binding gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 375,
    });
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      value: 500,
    });
    mockAddToCart.mockReturnValue('applied');
  });

  it('stays in resolving state while awaitingTenantBinding is true without showing unavailable or false stock failures', () => {
    mockUseCart.mockReturnValue({
      addToCart: mockAddToCart,
      awaitingTenantBinding: true,
      cart: [],
      updateQuantity: vi.fn(),
    });

    const { rerender } = render(<StickyAddToCart product={product} />);

    const pendingButton = screen.getByRole('button', { name: 'Preparing...' });
    expect(pendingButton).toBeDisabled();
    expect(pendingButton).toHaveAttribute('aria-busy', 'true');
    expect(mockToast).not.toHaveBeenCalled();

    mockUseCart.mockReturnValue({
      addToCart: mockAddToCart,
      awaitingTenantBinding: false,
      cart: [],
      updateQuantity: vi.fn(),
    });
    rerender(<StickyAddToCart product={product} />);

    const readyButton = screen.getByRole('button', { name: 'Add' });
    expect(readyButton).not.toBeDisabled();
    expect(readyButton).not.toHaveAttribute('aria-busy');
    fireEvent.click(readyButton);
    expect(mockAddToCart).toHaveBeenCalledTimes(1);
  });

  it('disables in-cart steppers while awaitingTenantBinding is true', () => {
    mockUseCart.mockReturnValue({
      addToCart: mockAddToCart,
      awaitingTenantBinding: true,
      cart: [
        {
          ...product,
          cartItemId: 'line-1',
          quantity: 2,
          variantAttributes: {},
        },
      ],
      updateQuantity: vi.fn(),
    });

    render(<StickyAddToCart product={product} />);

    expect(screen.getByRole('button', { name: 'minus' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'plus' })).toBeDisabled();
  });
});
