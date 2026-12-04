import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CheckoutStepSection } from './CheckoutStepSection';

const props = {
  id: 'step',
  title: 'Payment',
  number: 3,
  completed: false,
  onOpen: vi.fn(),
  children: <button type="button">Pay</button>,
};
it('does not steal focus when persisted state activates a step during hydration', () => {
  const { rerender } = render(
    <CheckoutStepSection {...props} active={false} />
  );
  rerender(<CheckoutStepSection {...props} active />);
  expect(screen.getByRole('button', { name: 'Payment' })).not.toHaveFocus();
});
it('focuses the heading when the parent requests focus for a step transition', () => {
  const { rerender } = render(
    <CheckoutStepSection {...props} active={false} />
  );
  rerender(<CheckoutStepSection {...props} active focusOnActivate />);
  expect(screen.getByRole('button', { name: 'Payment' })).toHaveFocus();
});
it('omits aria-label and exposes the completed summary and Edit affordance to assistive technology', () => {
  render(
    <CheckoutStepSection
      {...props}
      active={false}
      completed
      summary="Card selected"
    />
  );
  const button = screen.getByRole('button', {
    name: 'Payment Card selected Edit',
  });
  expect(button).not.toHaveAttribute('aria-label');
  expect(button).toHaveAccessibleDescription('Card selected');
  expect(screen.getByText('Card selected')).not.toHaveAttribute('aria-hidden');
  expect(screen.getByText('Edit')).not.toHaveAttribute('aria-hidden');
});

it('exposes the active theme state on the checkout section shell', () => {
  const { rerender } = render(<CheckoutStepSection {...props} active />);
  const shell = screen
    .getByRole('button', { name: 'Payment' })
    .closest('.ogabassey-checkout-page__step');
  expect(shell).toHaveAttribute('data-active', 'true');
  rerender(<CheckoutStepSection {...props} active={false} />);
  expect(shell).toHaveAttribute('data-active', 'false');
});
