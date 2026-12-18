import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AccountSettingsSidebar } from './account-settings-sidebar';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: ReactNode;
    href: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

describe('AccountSettingsSidebar', () => {
  it('renders customer summary stats, sign out button, and deletion link for ogabassey', () => {
    const onLogout = vi.fn();
    render(
      <AccountSettingsSidebar
        basePath="/ogabassey"
        currencySymbol="₦"
        customer={{
          created_at: '2025-03-10T00:00:00.000Z',
          store_credit: 2500,
          total_orders: 4,
          total_spent: 150000,
        }}
        isOgabassey={true}
        onLogout={onLogout}
      />
    );

    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByText('₦150,000')).toBeInTheDocument();
    expect(screen.getByText('₦2,500')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));
    expect(onLogout).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('link', { name: 'View deletion instructions' })
    ).toHaveAttribute('href', '/ogabassey/delete-account');
  });

  it('shows N/A when created_at is missing and hides deletion card for other merchants', () => {
    render(
      <AccountSettingsSidebar
        basePath=""
        currencySymbol="$"
        customer={{}}
        isOgabassey={false}
        onLogout={vi.fn()}
      />
    );

    expect(screen.getByText('N/A')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'View deletion instructions' })
    ).not.toBeInTheDocument();
  });
});
