import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AnchorHTMLAttributes } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import CustomerAddressesPage from './page';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  toast: vi.fn(),
  updateCustomer: vi.fn(),
  merchant: { country: 'NG' },
  basePath: '/merchant',
  isAuthenticated: true,
}));

vi.mock('next/link', () => ({
  default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} />,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchant: () => ({
    basePath: mocks.basePath,
    loading: false,
    merchant: mocks.merchant,
  }),
}));
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mocks.toast }),
}));
vi.mock('@/contexts/customer-auth-context', () => ({
  useCustomerAuth: () => ({
    customer: {
      first_name: 'Tomi',
      last_name: 'Preview',
      phone: '+2348000000000',
    },
    isAuthenticated: mocks.isAuthenticated,
    isLoading: false,
    updateCustomer: mocks.updateCustomer,
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isAuthenticated = true;
  mocks.updateCustomer.mockResolvedValue({ success: true });
});

it('keeps account navigation within the merchant storefront', () => {
  render(<CustomerAddressesPage />);
  expect(screen.getByRole('link', { name: 'Back to account' })).toHaveAttribute(
    'href',
    '/merchant/account'
  );
});

it('preserves the merchant return path through sign-in', () => {
  mocks.isAuthenticated = false;
  render(<CustomerAddressesPage />);
  expect(mocks.push).toHaveBeenCalledWith(
    '/merchant/account/login?redirect=%2Fmerchant%2Faccount%2Faddresses'
  );
});

it('blocks incomplete submissions and saves a valid address without requiring a label', async () => {
  render(<CustomerAddressesPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /add .*address/i })[0]);
  const save = screen.getByRole('button', { name: 'Save Address' });
  fireEvent.click(save);
  expect(mocks.updateCustomer).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText('Street Address'), {
    target: { value: '12 Example Street' },
  });
  fireEvent.change(screen.getByLabelText('City'), {
    target: { value: 'Ikeja' },
  });
  fireEvent.change(screen.getByLabelText('State/Province'), {
    target: { value: 'Lagos' },
  });
  fireEvent.click(save);

  await waitFor(() =>
    expect(mocks.updateCustomer).toHaveBeenCalledWith({
      saved_addresses: [
        expect.objectContaining({
          label: '12 Example Street',
          country: 'NG',
          is_default: true,
        }),
      ],
    })
  );
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  );
});
