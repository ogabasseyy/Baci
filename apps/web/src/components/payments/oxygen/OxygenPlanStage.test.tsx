import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { testBookingHomeAddress } from '@/lib/payments/oxygen/booking-home-address.test-support';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { OxygenPlanStage } from './OxygenPlanStage';

vi.mock('./OxygenBookingAddress', () => ({
  OxygenBookingAddress: () => <p>Confirm a residence</p>,
}));
vi.mock('./OxygenPlanRequired', () => ({
  OxygenPlanRequired: ({ submit }: { submit: (command: object) => void }) => (
    <button
      type="button"
      onClick={() =>
        submit({ action: 'book', equityPercentage: 25, tenure: 3 })
      }
    >
      Book
    </button>
  ),
}));

it('blocks the plan until confirmation and adds the address to booking', () => {
  const snapshot = {
    state: { offers: [{ tenure: 3, loanAmount: 50000 }] },
  } as OxygenRuntimeSnapshot;
  const props = {
    snapshot,
    disabled: false,
    submit: vi.fn(),
    onAddressChange: vi.fn(),
  };
  const view = render(<OxygenPlanStage {...props} />);
  expect(screen.getByText('Confirm a residence')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Book' })).toBeNull();
  view.rerender(
    <OxygenPlanStage
      {...props}
      address={{ ...testBookingHomeAddress, landmark: '' }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Book' }));
  expect(props.submit).toHaveBeenCalledWith({
    action: 'book',
    tenure: 3,
    equityPercentage: 25,
    homeAddress: testBookingHomeAddress,
  });
});
