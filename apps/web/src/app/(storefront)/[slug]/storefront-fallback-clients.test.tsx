import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StorefrontNotFoundClient } from './storefront-fallback-clients';

vi.mock('./storefront-not-found-content', () => ({
  StorefrontNotFoundContent: () => (
    <div data-testid="storefront-not-found-content">Page Not Found</div>
  ),
}));

describe('StorefrontNotFoundClient', () => {
  it('lazy-loads and renders StorefrontNotFoundContent inside Suspense', async () => {
    render(<StorefrontNotFoundClient />);

    await waitFor(() => {
      expect(
        screen.getByTestId('storefront-not-found-content')
      ).toHaveTextContent('Page Not Found');
    });
  });
});
