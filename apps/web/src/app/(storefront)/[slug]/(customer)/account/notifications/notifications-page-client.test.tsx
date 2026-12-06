import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationsPageClient } from './notifications-page-client';

const mockUseMerchant = vi.fn();
const mockUseCustomerAuth = vi.fn();

vi.mock('next/link', () => ({
  default: ({
    href,
    className,
    children,
  }: {
    href: string;
    className?: string;
    children: ReactNode;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

vi.mock('@/components/storefront/ogabassey/pages/notifications', () => ({
  OgabasseyV2Notifications: ({
    merchantId,
    accountHref,
  }: {
    merchantId: string;
    accountHref: string;
  }) => (
    <div
      data-testid="ogabassey-notifications"
      data-merchant-id={merchantId}
      data-account-href={accountHref}
    />
  ),
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchant: () => mockUseMerchant(),
}));

vi.mock('@/contexts/customer-auth-context', () => ({
  useCustomerAuth: () => mockUseCustomerAuth(),
}));

describe('NotificationsPageClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders loading status while merchant or auth state is resolving', () => {
    mockUseMerchant.mockReturnValue({
      merchant: null,
      loading: true,
      basePath: '',
    });
    mockUseCustomerAuth.mockReturnValue({
      customer: null,
      isAuthenticated: false,
      isLoading: false,
    });

    render(<NotificationsPageClient />);

    expect(
      screen.getByRole('heading', { name: 'Notifications' })
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Checking your account…'
    );
  });

  it('renders sign-in link with redirect query when unauthenticated', () => {
    mockUseMerchant.mockReturnValue({
      merchant: { id: 'm-1' },
      loading: false,
      basePath: '/ogabassey',
    });
    mockUseCustomerAuth.mockReturnValue({
      customer: null,
      isAuthenticated: false,
      isLoading: false,
    });

    render(<NotificationsPageClient />);

    expect(
      screen.getByText('Sign in to see updates about your device savings.')
    ).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Sign in' });
    expect(link).toHaveAttribute(
      'href',
      '/ogabassey/account/login?redirect=%2Fogabassey%2Faccount%2Fnotifications'
    );
  });

  it('renders OgabasseyV2Notifications when customer is authenticated and merchant is loaded', () => {
    mockUseMerchant.mockReturnValue({
      merchant: { id: 'merchant-99' },
      loading: false,
      basePath: '/shop',
    });
    mockUseCustomerAuth.mockReturnValue({
      customer: { id: 'cust-7' },
      isAuthenticated: true,
      isLoading: false,
    });

    render(<NotificationsPageClient />);

    const view = screen.getByTestId('ogabassey-notifications');
    expect(view).toHaveAttribute('data-merchant-id', 'merchant-99');
    expect(view).toHaveAttribute('data-account-href', '/shop/account');
  });

  it('falls back to sign-in prompt when merchant id is missing even if authenticated', () => {
    mockUseMerchant.mockReturnValue({
      merchant: null,
      loading: false,
    });
    mockUseCustomerAuth.mockReturnValue({
      customer: { id: 'cust-7' },
      isAuthenticated: true,
      isLoading: false,
    });

    render(<NotificationsPageClient />);

    const link = screen.getByRole('link', { name: 'Sign in' });
    expect(link).toHaveAttribute(
      'href',
      '/account/login?redirect=%2Faccount%2Fnotifications'
    );
  });
});
