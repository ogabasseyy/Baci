import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useV2Saved, V2SavedProvider } from '../providers/v2-saved-context';
import type { Product } from '../types';
import { SavedPage } from './saved-page';

const auth = vi.hoisted(() => ({ isAuthenticated: false, isLoading: false }));
vi.mock('@/contexts/customer-auth-context', () => ({
  useCustomerAuth: () => auth,
}));
vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () => ({ basePath: '/ogabassey' }),
}));
vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: () => null,
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const product: Product = {
  id: 'iphone-14',
  slug: 'iphone-14',
  name: 'iPhone 14',
  category: 'Smartphones',
  category_slug: 'smartphones',
  image: '/iphone-14.webp',
  description: 'An iPhone',
  price: '₦440,000',
};

function SaveProduct() {
  const { toggleSaved } = useV2Saved();
  return (
    <button type="button" onClick={() => toggleSaved(product)}>
      Save iPhone 14
    </button>
  );
}

function renderSavedPage() {
  return render(
    <V2SavedProvider>
      <SaveProduct />
      <SavedPage accountWishlist={<p>Account items</p>} />
    </V2SavedProvider>
  );
}

describe('Ogabassey wishlist', () => {
  beforeEach(() => {
    localStorage.clear();
    auth.isAuthenticated = false;
  });

  it('shows the device save after reload and remembers removal', async () => {
    const firstView = renderSavedPage();
    fireEvent.click(screen.getByRole('button', { name: 'Save iPhone 14' }));
    await screen.findByRole('heading', { name: 'iPhone 14' });
    firstView.unmount();

    const secondView = renderSavedPage();
    window.dispatchEvent(new Event('scroll'));
    const remove = await screen.findByRole('button', {
      name: 'Remove iPhone 14 from wishlist',
    });
    fireEvent.click(remove);
    await screen.findByRole('heading', { name: 'No saved items yet' });
    await waitFor(() =>
      expect(localStorage.getItem('ogabassey_v2_saved')).toBe('[]')
    );
    secondView.unmount();

    renderSavedPage();
    window.dispatchEvent(new Event('scroll'));
    await screen.findByRole('heading', { name: 'No saved items yet' });
    expect(
      screen.getByRole('link', { name: 'Browse products' })
    ).toHaveAttribute('href', '/ogabassey/products');
  });

  it('offers sign-in for account saves and renders the account list after authentication', () => {
    const firstView = renderSavedPage();
    fireEvent.click(screen.getByRole('button', { name: 'Account wishlist' }));
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/ogabassey/account/login?redirect=%2Fogabassey%2Fwishlist'
    );
    firstView.unmount();

    auth.isAuthenticated = true;
    renderSavedPage();
    fireEvent.click(screen.getByRole('button', { name: 'Account wishlist' }));
    expect(screen.getByText('Account items')).toBeInTheDocument();
  });
});
