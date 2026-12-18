import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OxygenBankNameReview } from './OxygenBankNameReview';

it('leaves the identity untouched until the customer explicitly accepts', () => {
  const onUpdateName = vi.fn();
  render(
    <OxygenBankNameReview
      name="ADA OBI"
      identity={{ first_name: 'Ad', last_name: 'Obi' }}
      busy={false}
      onUpdateName={onUpdateName}
    />
  );
  expect(onUpdateName).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole('button', { name: 'Update name to match bank' })
  );
  expect(onUpdateName).toHaveBeenCalledWith({
    first_name: 'ADA',
    last_name: 'OBI',
  });
  expect(screen.getByLabelText('Review first name')).toBeEnabled();
});
