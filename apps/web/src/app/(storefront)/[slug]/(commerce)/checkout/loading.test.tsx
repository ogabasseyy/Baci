import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import CheckoutLoading from './loading';

it('exposes a busy checkout status while hiding the skeleton from assistive technology', () => {
  render(<CheckoutLoading />);
  expect(
    screen.getByRole('status', { name: 'Loading checkout' })
  ).toHaveAttribute('aria-busy', 'true');
  const secureCheckoutHeadings = screen.getAllByText('Secure Checkout');
  expect(secureCheckoutHeadings.length).toBeGreaterThan(0);
  for (const heading of secureCheckoutHeadings) {
    expect(heading.closest('[aria-hidden]')).toHaveAttribute(
      'aria-hidden',
      'true'
    );
  }
  expect(screen.getByRole('status', { name: 'Loading checkout' })).toHaveClass(
    'bg-store-secondary'
  );
  expect(
    screen.getByText('Contact Information').closest('section')
  ).toHaveClass('bg-store-background', 'border-store-border');
});
