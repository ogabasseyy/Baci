import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OrderSuccessRecoveryAction } from './order-success-recovery-action';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const getHref = (path: string) => `/test-store${path}`;

describe('OrderSuccessRecoveryAction', () => {
  it('renders Track My Order for guests on an expired link', () => {
    render(
      <OrderSuccessRecoveryAction
        getHref={getHref}
        hasExpiredLinkState
        hasRecoveryState
        isAuthenticated={false}
      />
    );

    expect(
      screen.getByRole('link', { name: /track my order/i })
    ).toHaveAttribute('href', '/test-store/track-order');
  });

  it('renders View My Orders for signed-in shoppers on an expired link', () => {
    render(
      <OrderSuccessRecoveryAction
        getHref={getHref}
        hasExpiredLinkState
        hasRecoveryState
        isAuthenticated
      />
    );

    expect(
      screen.getByRole('link', { name: /view my orders/i })
    ).toHaveAttribute('href', '/test-store/account/orders');
  });

  it('renders Return to Checkout for ordinary recovery state', () => {
    render(
      <OrderSuccessRecoveryAction
        getHref={getHref}
        hasExpiredLinkState={false}
        hasRecoveryState
        isAuthenticated={false}
      />
    );

    expect(
      screen.getByRole('link', { name: /return to checkout/i })
    ).toHaveAttribute('href', '/test-store/checkout');
  });

  it('renders nothing outside recovery state', () => {
    const { container } = render(
      <OrderSuccessRecoveryAction
        getHref={getHref}
        hasExpiredLinkState={false}
        hasRecoveryState={false}
        isAuthenticated={false}
      />
    );

    expect(container.firstChild).toBeNull();
  });
});
