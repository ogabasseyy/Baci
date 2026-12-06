import { fireEvent, render, screen } from '@testing-library/react-native';
import type { OxygenWorkflowController } from '@/services/oxygen/workflow';
import { id, snapshot } from '@/services/oxygen/workflow.test-support';
import { OxygenPendingRecovery } from './OxygenPendingRecovery';

it('routes a queued booking through confirmation and prevents a busy tap', () => {
  const recover = jest.fn();
  const onRecoverBooking = jest.fn();
  const props = {
    snapshot: {
      ...snapshot,
      pending: {
        action: 'book' as const,
        status: 'queued' as const,
        idempotencyKey: id,
        bookingTerms: { equityPercentage: 25, tenure: 3 },
      },
    },
    controller: { recover } as unknown as OxygenWorkflowController,
    onRecoverBooking,
  };
  const { rerender } = render(<OxygenPendingRecovery {...props} disabled />);
  const recoverButton = () =>
    screen.getByRole('button', { name: 'Recover saved progress' });
  expect(recoverButton()).toBeDisabled();
  fireEvent.press(recoverButton());
  expect(onRecoverBooking).not.toHaveBeenCalled();
  rerender(<OxygenPendingRecovery {...props} disabled={false} />);
  fireEvent.press(recoverButton());
  expect(onRecoverBooking).toHaveBeenCalledTimes(1);
  expect(recover).not.toHaveBeenCalled();
});
