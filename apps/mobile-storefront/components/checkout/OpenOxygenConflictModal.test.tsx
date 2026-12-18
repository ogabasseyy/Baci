import type { OpenOxygenCheckoutOrder } from '@baci/shared/oxygen';
import { fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { OpenOxygenConflictModal } from './OpenOxygenConflictModal';

const OPEN_ORDER: OpenOxygenCheckoutOrder = {
  orderId: '11111111-1111-4111-8111-111111111111',
  orderNumber: 'ORD-261208-0001',
  total: 120_000,
  currency: 'NGN',
  stage: 'payment_setup',
  canCancel: true,
};

describe('OpenOxygenConflictModal', () => {
  it('renders nothing when no open order is active', () => {
    render(
      <OpenOxygenConflictModal
        colors={Colors.light}
        openOrder={null}
        onResolve={jest.fn()}
      />
    );

    expect(screen.queryByText('Open Oxygen Order Found')).toBeNull();
  });

  it('displays order details and resolves all three actions', () => {
    const onResolve = jest.fn();
    render(
      <OpenOxygenConflictModal
        colors={Colors.light}
        openOrder={OPEN_ORDER}
        onResolve={onResolve}
      />
    );

    expect(screen.getByText('Open Oxygen Order Found')).toBeTruthy();
    expect(screen.getByText(/ORD-261208-0001/)).toBeTruthy();
    expect(screen.getByText(/NGN 120,000/)).toBeTruthy();

    fireEvent.press(
      screen.getByRole('button', { name: 'Resume Existing Order' })
    );
    fireEvent.press(screen.getByRole('button', { name: 'Cancel Older Order' }));
    fireEvent.press(
      screen.getByRole('button', { name: 'Keep Existing Order' })
    );
    fireEvent.press(
      screen.getByRole('button', { name: 'Dismiss open Oxygen order dialog' })
    );

    expect(onResolve).toHaveBeenNthCalledWith(1, 'resume');
    expect(onResolve).toHaveBeenNthCalledWith(2, 'cancel_and_continue');
    expect(onResolve).toHaveBeenNthCalledWith(3, 'keep');
    expect(onResolve).toHaveBeenNthCalledWith(4, 'keep');
  });

  it('hides Cancel Older Order when canCancel is false', () => {
    render(
      <OpenOxygenConflictModal
        colors={Colors.light}
        openOrder={{ ...OPEN_ORDER, canCancel: false }}
        onResolve={jest.fn()}
      />
    );

    expect(
      screen.queryByRole('button', { name: 'Cancel Older Order' })
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Resume Existing Order' })
    ).toBeTruthy();
  });
});

it('explains an eligibility hold without suggesting an unavailable cancellation', () => {
  render(
    <OpenOxygenConflictModal
      colors={Colors.light}
      openOrder={{
        ...OPEN_ORDER,
        stage: 'eligibility_required',
        canCancel: false,
      }}
      onResolve={jest.fn()}
    />
  );
  expect(screen.getByText(/eligibility check/i)).toBeTruthy();
  expect(screen.queryByText(/eligibility_required|cancel it/i)).toBeNull();
});

it('identifies the previously closed order and the remaining unpaid one separately', () => {
  render(
    <OpenOxygenConflictModal
      openOrder={{
        ...OPEN_ORDER,
        canCancel: false,
        previousOrderNumber: 'ORD-CLOSED',
      }}
      colors={Colors.light}
      onResolve={jest.fn()}
    />
  );
  expect(screen.getByText(/ORD-CLOSED/)).toBeTruthy();
  expect(screen.queryByText(/or cancel it/i)).toBeNull();
});
