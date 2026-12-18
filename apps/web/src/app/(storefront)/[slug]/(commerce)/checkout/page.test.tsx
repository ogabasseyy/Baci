import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('./checkout-content', () => ({
  CheckoutContent: () => {
    throw new Promise(() => {});
  },
}));

import CheckoutPage, { metadata } from './page';

it('streams a loading placeholder while checkout route data is pending', () => {
  render(<CheckoutPage params={new Promise(() => {})} />);
  const status = screen.getByRole('status', { name: 'Loading checkout' });
  expect(status).toHaveClass('ogabassey-checkout-page');
  expect(screen.getAllByText('Secure Checkout')).toHaveLength(2);
  expect(screen.getByText('Contact Information')).toBeInTheDocument();
  expect(screen.getByText('Delivery Method')).toBeInTheDocument();
  expect(screen.getByText('Order Summary')).toBeInTheDocument();
  expect(screen.queryByText('Loading checkout…')).not.toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('keeps checkout private and lets the merchant title template supply branding', () => {
  expect(metadata.robots).toEqual({ index: false, follow: false });
  expect(metadata.title).toBe('Checkout');
});
