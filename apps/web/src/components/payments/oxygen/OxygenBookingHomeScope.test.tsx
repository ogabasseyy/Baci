import { fireEvent, render, screen } from '@testing-library/react';
import { useContext } from 'react';
import { expect, it } from 'vitest';
import { testBookingHomeAddress } from '@/lib/payments/oxygen/booking-home-address.test-support';
import { OxygenBookingHomeScope } from './OxygenBookingHomeScope';
import { OxygenBookingHomeContext } from './oxygen-booking-home-context';

function Confirm() {
  const [address, setAddress] = useContext(OxygenBookingHomeContext);
  return (
    <button
      type="button"
      onClick={() => setAddress({ ...testBookingHomeAddress, landmark: '' })}
    >
      {address?.street ?? 'Confirm'}
    </button>
  );
}

it('shares the address between checkout descendants and clears it with a new scope', () => {
  const view = render(
    <OxygenBookingHomeScope key="first">
      <Confirm />
      <Confirm />
    </OxygenBookingHomeScope>
  );
  fireEvent.click(screen.getAllByText('Confirm')[0]);
  expect(screen.getAllByText(testBookingHomeAddress.street)).toHaveLength(2);
  view.rerender(
    <OxygenBookingHomeScope key="second">
      <Confirm />
    </OxygenBookingHomeScope>
  );
  expect(screen.getByText('Confirm')).toBeVisible();
});
