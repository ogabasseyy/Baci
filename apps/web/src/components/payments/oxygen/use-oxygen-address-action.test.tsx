import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { testBookingHomeAddress } from '@/lib/payments/oxygen/booking-home-address.test-support';
import { OxygenBookingHomeScope } from './OxygenBookingHomeScope';
import { useOxygenAddressAction } from './use-oxygen-address-action';

const home = { ...testBookingHomeAddress, landmark: '' };
vi.mock('./OxygenBookingAddress', () => ({
  OxygenBookingAddress: ({
    onConfirm,
  }: {
    onConfirm: (address: typeof home) => void;
  }) => (
    <button type="button" onClick={() => onConfirm(home)}>
      Confirm home
    </button>
  ),
}));

it('cancels, preserves the first deferred action and reuses the confirmed address', () => {
  const { result } = renderHook(() => useOxygenAddressAction('workflow'), {
    wrapper: OxygenBookingHomeScope,
  });
  const first = vi.fn();
  const second = vi.fn();
  act(() => result.current.run(first));
  const view = render(result.current.prompt);
  fireEvent.click(screen.getByText('Back to payment plans'));
  expect(result.current.prompt).toBeNull();
  expect(first).not.toHaveBeenCalled();

  act(() => {
    result.current.run(first);
    result.current.run(second);
  });
  view.rerender(result.current.prompt);
  fireEvent.click(screen.getByText('Confirm home'));
  expect(first).toHaveBeenCalledWith(home);
  expect(second).not.toHaveBeenCalled();
  act(() => result.current.run(second));
  expect(second).toHaveBeenCalledWith(home);
});
