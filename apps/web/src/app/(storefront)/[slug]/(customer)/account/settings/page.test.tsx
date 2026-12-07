import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AnchorHTMLAttributes } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import CustomerSettingsPage from './page';

const mocks = vi.hoisted(() => ({
  logout: vi.fn(),
  push: vi.fn(),
  toast: vi.fn(),
  updateCustomer: vi.fn(),
  merchant: { loading: false, basePath: '', merchant: { slug: 'ogabassey' } },
  auth: { isAuthenticated: true, isLoading: false },
  customer: {
    first_name: 'Shopper',
    last_name: 'One',
    email: 'fixture@example.invalid',
  },
}));
vi.mock('next/link', () => ({
  default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} />,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchant: () => mocks.merchant,
}));
vi.mock('@/hooks/use-currency', () => ({
  useCurrency: () => ({ currencySymbol: '₦' }),
}));
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mocks.toast }),
}));
vi.mock('@/contexts/customer-auth-context', () => ({
  useCustomerAuth: () => ({
    customer: mocks.customer,
    ...mocks.auth,
    logout: mocks.logout,
    updateCustomer: mocks.updateCustomer,
  }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.merchant.basePath = '';
  mocks.auth.isAuthenticated = true;
});
it('keeps the shopper on settings and offers retry when cart revocation prevents logout', async () => {
  mocks.logout.mockRejectedValue(new Error('revocation unavailable'));
  render(<CustomerSettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));
  await waitFor(() =>
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Could not sign out',
        variant: 'destructive',
      })
    )
  );
  expect(mocks.push).not.toHaveBeenCalled();
});
it('navigates away only after logout is acknowledged', async () => {
  mocks.logout.mockResolvedValue(undefined);
  render(<CustomerSettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));
  await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/'));
  expect(mocks.toast).not.toHaveBeenCalled();
});

it('opens the right merchant account and signs out to that storefront', async () => {
  mocks.merchant.basePath = '/merchant';
  mocks.logout.mockResolvedValue(undefined);
  render(<CustomerSettingsPage />);

  expect(screen.getByRole('link', { name: 'Back to account' })).toHaveAttribute(
    'href',
    '/merchant/account'
  );
  fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));
  await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/merchant'));
});

it('links to the store’s account deletion guidance from settings', () => {
  mocks.merchant.basePath = '/ogabassey';
  render(<CustomerSettingsPage />);

  expect(
    screen.getByRole('link', { name: 'View deletion instructions' })
  ).toHaveAttribute('href', '/ogabassey/delete-account');
});

it('sends signed-out customers to the merchant login with a settings return path', async () => {
  mocks.merchant.basePath = '/merchant';
  mocks.auth.isAuthenticated = false;
  render(<CustomerSettingsPage />);
  await waitFor(() =>
    expect(mocks.push).toHaveBeenCalledWith(
      '/merchant/account/login?redirect=%2Fmerchant%2Faccount%2Fsettings'
    )
  );
});

it('saves profile edits while keeping the email read-only', async () => {
  mocks.updateCustomer.mockResolvedValue({ success: true });
  render(<CustomerSettingsPage />);

  expect(screen.getByLabelText('Email')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Full Name'), {
    target: { value: 'Tomi Preview' },
  });
  fireEvent.change(screen.getByLabelText('Phone Number'), {
    target: { value: '+2348000000000' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

  expect(mocks.updateCustomer).toHaveBeenCalledWith({
    first_name: 'Tomi',
    last_name: 'Preview',
    phone: '+2348000000000',
  });
  await waitFor(() =>
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Settings saved' })
    )
  );
});

it('keeps profile edits available after a failed save', async () => {
  mocks.updateCustomer.mockResolvedValue({
    success: false,
    error: 'Try again',
  });
  render(<CustomerSettingsPage />);

  fireEvent.change(screen.getByLabelText('Full Name'), {
    target: { value: 'Tomi Preview' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() =>
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Error', description: 'Try again' })
    )
  );
  expect(screen.getByLabelText('Full Name')).toHaveValue('Tomi Preview');
  expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled();
});
