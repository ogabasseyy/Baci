import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OxygenEligibilityUnavailable } from './OxygenEligibilityUnavailable';

it('explains that no installment plan is available and progress is saved', () => {
  render(<OxygenEligibilityUnavailable />);
  expect(
    screen.getByRole('heading', {
      name: 'No installment plan is available right now',
    })
  ).toBeDefined();
  expect(screen.getByText(/Your application is saved/)).toBeDefined();
});

it('offers an explicit button to choose another payment method when wired', () => {
  const onChooseAnotherPaymentMethod = vi.fn();
  render(
    <OxygenEligibilityUnavailable
      onChooseAnotherPaymentMethod={onChooseAnotherPaymentMethod}
    />
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Choose another payment method' })
  );
  expect(onChooseAnotherPaymentMethod).toHaveBeenCalledTimes(1);
});
