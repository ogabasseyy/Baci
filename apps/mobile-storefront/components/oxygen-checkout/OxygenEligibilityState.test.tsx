import { oxygenBankNameUpdate } from '@baci/shared/oxygen';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { OxygenEligibilityState } from './OxygenEligibilityState';

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'light',
}));

it('explains a financial-details mismatch and lets the customer retry deliberately', () => {
  const retry = jest.fn();
  render(
    <OxygenEligibilityState
      status="failed"
      failureReason="financial_details_mismatch"
      delayed={false}
      disabled={false}
      hasError={false}
      onRetry={retry}
      onViewOrders={jest.fn()}
    />
  );
  expect(screen.getByText(/contact your bank/i)).toBeTruthy();
  expect(screen.queryByText('Checking your payment options')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(retry).toHaveBeenCalledTimes(1);
});

it('shows saved progress instead of an endless spinner when Oxygen is taking longer', () => {
  render(
    <OxygenEligibilityState
      status="pending"
      delayed
      disabled={false}
      hasError={false}
      onRetry={jest.fn()}
      onViewOrders={jest.fn()}
    />
  );
  expect(screen.getByText(/taking longer/i)).toBeTruthy();
  expect(screen.queryByText('Checking your payment options')).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Check for an update' })
  ).toBeTruthy();
});

it('explains a completed ineligible decision instead of showing a blank screen', () => {
  const viewOrders = jest.fn();
  render(
    <OxygenEligibilityState
      status="completed"
      eligible={false}
      delayed={false}
      disabled={false}
      hasError={false}
      onRetry={jest.fn()}
      onViewOrders={viewOrders}
    />
  );
  expect(screen.getByText(/couldn’t offer a payment plan/i)).toBeTruthy();
  expect(screen.getByText(/another payment method/i)).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'View my orders' }));
  expect(viewOrders).toHaveBeenCalledTimes(1);
});

it('shows the provider-reported stage and lets the customer check for an update', () => {
  const check = jest.fn();
  render(
    <OxygenEligibilityState
      status="pending"
      progress="credit_score"
      delayed
      disabled={false}
      hasError={false}
      onRetry={check}
      onViewOrders={jest.fn()}
    />
  );
  expect(screen.getByText('Oxygen is checking your credit score')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Check for an update' }));
  expect(check).toHaveBeenCalledTimes(1);
});

it('avoids assuming email delivery when pending with bank_status NOT_DONE and no progress', () => {
  const check = jest.fn();
  const { rerender } = render(
    <OxygenEligibilityState
      status="pending"
      bankStatus="NOT_DONE"
      delayed={false}
      disabled={false}
      hasError={false}
      onRetry={check}
      onViewOrders={jest.fn()}
    />
  );
  expect(screen.getByText('Bank confirmation is pending')).toBeTruthy();
  expect(screen.queryByText(/spam or junk/i)).toBeNull();
  expect(screen.queryByText(/bank-statement linking instructions/i)).toBeNull();
  expect(screen.queryByText(/Continue saved Oxygen checkout/)).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Check for an update' })
  ).toBeEnabled();
  expect(check).not.toHaveBeenCalled();

  rerender(
    <OxygenEligibilityState
      status="pending"
      bankStatus="NOT_DONE"
      delayed
      disabled={false}
      hasError={false}
      onRetry={check}
      onViewOrders={jest.fn()}
    />
  );
  expect(screen.getByText('Bank confirmation is pending')).toBeTruthy();
  expect(screen.queryByText(/spam or junk/i)).toBeNull();
  expect(screen.queryByText(/bank-statement linking instructions/i)).toBeNull();
  expect(screen.queryByText(/taking longer/i)).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Check for an update' }));
  expect(check).toHaveBeenCalledTimes(1);
});

it('preserves bank_statement heading and adds unconfirmed reminder while bankStatus is NOT_DONE, then clears reminder when DONE', () => {
  const { rerender } = render(
    <OxygenEligibilityState
      status="pending"
      progress="bank_statement"
      bankStatus="NOT_DONE"
      delayed={false}
      disabled={false}
      hasError={false}
      onRetry={jest.fn()}
      onViewOrders={jest.fn()}
    />
  );
  expect(
    screen.getByText('Oxygen is checking your bank statement')
  ).toBeTruthy();
  expect(screen.getByText(/bank statement is not confirmed yet/i)).toBeTruthy();
  expect(screen.queryByText(/spam or junk/i)).toBeNull();

  rerender(
    <OxygenEligibilityState
      status="pending"
      progress="bank_statement"
      bankStatus="NOT_DONE"
      delayed
      disabled={false}
      hasError={false}
      onRetry={jest.fn()}
      onViewOrders={jest.fn()}
    />
  );
  expect(
    screen.getByText('Oxygen is checking your bank statement')
  ).toBeTruthy();
  expect(screen.getByText(/bank statement is not confirmed yet/i)).toBeTruthy();
  expect(screen.queryByText(/spam or junk/i)).toBeNull();

  rerender(
    <OxygenEligibilityState
      status="pending"
      progress="bank_statement"
      bankStatus="DONE"
      delayed
      disabled={false}
      hasError={false}
      onRetry={jest.fn()}
      onViewOrders={jest.fn()}
    />
  );
  expect(
    screen.getByText('Oxygen is checking your bank statement')
  ).toBeTruthy();
  expect(screen.queryByText(/spam or junk/i)).toBeNull();
});

it('hides bank-linking email guidance when identity prerequisites are not complete', () => {
  render(
    <OxygenEligibilityState
      status="pending"
      identityComplete={false}
      bankStatus="NOT_DONE"
      delayed={false}
      disabled={false}
      hasError={false}
      onRetry={jest.fn()}
      onViewOrders={jest.fn()}
    />
  );
  expect(screen.getByText('Checking your payment options')).toBeTruthy();
  expect(screen.queryByText('Bank confirmation is pending')).toBeNull();
});

it('displays bounded redacted failureExplanation when present instead of rubber-stamped fallback', () => {
  render(
    <OxygenEligibilityState
      status="failed"
      failureExplanation="Bank statement must cover at least 3 months."
      delayed={false}
      disabled={false}
      hasError={false}
      onRetry={jest.fn()}
      onViewOrders={jest.fn()}
    />
  );
  expect(
    screen.getByText(
      'Bank statement must cover at least 3 months. Try again or contact support for help. Your progress is saved.'
    )
  ).toBeTruthy();
});

it('lets a shopper leave a failed check without retrying', () => {
  const retry = jest.fn();
  const orders = jest.fn();
  render(
    <OxygenEligibilityState
      status="failed"
      delayed={false}
      disabled={false}
      hasError={false}
      onRetry={retry}
      onViewOrders={orders}
    />
  );
  fireEvent.press(screen.getByRole('button', { name: 'View my orders' }));
  expect(orders).toHaveBeenCalledTimes(1);
  expect(retry).not.toHaveBeenCalled();
});

it('explains an unconfirmed bank on a saved unexplained failure without dispatching', () => {
  const retry = jest.fn();
  render(
    <OxygenEligibilityState
      status="failed"
      bankStatus="NOT_DONE"
      identityComplete
      delayed={false}
      disabled={false}
      hasError={false}
      onRetry={retry}
      onViewOrders={jest.fn()}
    />
  );
  expect(screen.getByText(/bank account.*not.*confirmed/i)).toBeTruthy();
  expect(screen.queryByText(/email/i)).toBeNull();
  expect(screen.queryByText(/Continue saved Oxygen checkout/)).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Check for an update' })
  ).toBeEnabled();
  expect(retry).not.toHaveBeenCalled();
});
it('exits a rejected bank without replaying it', () => {
  const change = jest.fn();
  render(
    <OxygenEligibilityState
      status="failed"
      failureExplanation="Retry with another bank details"
      delayed={false}
      disabled={false}
      hasError={false}
      onRetry={jest.fn()}
      onViewOrders={jest.fn()}
      onChooseAnotherPaymentMethod={change}
    />
  );
  expect(screen.queryByText('Try again')).toBeNull();
  fireEvent.press(screen.getByText('Choose another payment method'));
  expect(change).toHaveBeenCalledTimes(1);
});
it('compares complete name tokens and keeps known surname-first ordering', () => {
  expect(oxygenBankNameUpdate('Ada', 'Okoro', 'OKORO ADA CHI')).toBeNull();
  expect(oxygenBankNameUpdate('Ad', 'Okoro', 'OKORO ADA CHI')).toEqual({
    first_name: 'ADA',
    last_name: 'OKORO',
  });
  expect(oxygenBankNameUpdate('Ada', 'Okoro', 'Ada')).toBeNull();
});
it('keeps slow checks in progress without an error or retry button', () => {
  jest.useFakeTimers();
  try {
    render(
      <OxygenEligibilityState
        delayed={false}
        disabled
        hasError={false}
        onRetry={jest.fn()}
        onViewOrders={jest.fn()}
      />
    );
    act(() => {
      jest.advanceTimersByTime(40000);
    });
    expect(screen.getByText(/still checking your bank details/)).toBeTruthy();
    expect(screen.queryByText('Try again')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});
