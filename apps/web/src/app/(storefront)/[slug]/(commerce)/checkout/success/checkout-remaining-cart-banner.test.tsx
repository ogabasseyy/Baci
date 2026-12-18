import { render, screen } from '@testing-library/react';
import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CheckoutRemainingCartBanner } from './checkout-remaining-cart-banner';

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('CheckoutRemainingCartBanner', () => {
  it('renders nothing when no items remain in the cart', () => {
    const { container } = render(
      <CheckoutRemainingCartBanner
        remainingCount={0}
        getHref={(path) => `/ogabassey${path}`}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders singular and plural remaining-item notices with checkout and cart links', () => {
    const { rerender } = render(
      <CheckoutRemainingCartBanner
        remainingCount={1}
        getHref={(path) => `/ogabassey${path}`}
      />
    );

    expect(
      screen.getByRole('heading', {
        name: /you still have 1 item waiting in your cart/i,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /checkout remaining items/i })
    ).toHaveAttribute('href', '/ogabassey/checkout');
    expect(screen.getByRole('link', { name: /view cart/i })).toHaveAttribute(
      'href',
      '/ogabassey/cart'
    );

    rerender(
      <CheckoutRemainingCartBanner
        remainingCount={3}
        getHref={(path) => path}
      />
    );
    expect(
      screen.getByRole('heading', {
        name: /you still have 3 items waiting in your cart/i,
      })
    ).toBeInTheDocument();
  });
});
