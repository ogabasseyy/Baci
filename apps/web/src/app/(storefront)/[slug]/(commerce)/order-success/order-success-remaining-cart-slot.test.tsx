import { render, screen } from '@testing-library/react';
import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cartContext: null as { cart: { id: string }[] } | null,
}));

vi.mock('@/hooks/cart', () => ({
  useCartSafe: () => mocks.cartContext,
}));
vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    className,
  }: {
    children: React.ReactNode;
    href: string;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

import { OrderSuccessRemainingCartSlot } from './order-success-remaining-cart-slot';

describe('OrderSuccessRemainingCartSlot', () => {
  beforeEach(() => {
    mocks.cartContext = null;
  });

  it('renders the remaining-cart banner on /order-success when items remain after partial POD checkout', () => {
    mocks.cartContext = { cart: [{ id: 'item-1' }, { id: 'item-2' }] };

    render(
      <OrderSuccessRemainingCartSlot
        getHref={(path) => `/ogabassey${path}`}
        show
      />
    );

    expect(
      screen.getByText(/you still have 2 items waiting in your cart/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /checkout remaining items/i })
    ).toHaveAttribute('href', '/ogabassey/checkout');
  });

  it('renders nothing when show is false or cart is empty', () => {
    mocks.cartContext = { cart: [{ id: 'item-1' }] };
    const { container, rerender } = render(
      <OrderSuccessRemainingCartSlot getHref={(path) => path} show={false} />
    );
    expect(container.firstChild).toBeNull();

    mocks.cartContext = { cart: [] };
    rerender(<OrderSuccessRemainingCartSlot getHref={(path) => path} show />);
    expect(container.firstChild).toBeNull();
  });
});
