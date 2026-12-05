import {
  firstSearchParam,
  getCloseConfirmationMessage,
  getWalletReturnHref,
} from './payment-gateway-controller.helpers';

it('advises wallet users to check an existing payment before trying again', () => {
  expect(getCloseConfirmationMessage('wallet')).toContain(
    'If you have already paid, check your wallet or funding status before trying again.'
  );
});

it('retains primary card recovery without claiming an order or a cancelled charge', () => {
  const message = getCloseConfirmationMessage('primary_wallet_card');
  expect(message).toContain('saved');
  expect(message).toContain('Do not pay again');
  expect(message).not.toContain('order');
});

it.each([
  undefined,
  '',
  'https://evil.test/phish',
  '/wallet?next=/orders',
])('falls back to the wallet for %p', (returnTo) => {
  expect(getWalletReturnHref(returnTo)).toBe('/wallet');
});

it.each([
  '/wallet?action=savings&savingsGoalId=owned-goal',
  '/wallet/savings/start?santaTarget=90',
])('preserves the validated in-app savings destination %s', (href) => {
  expect(getWalletReturnHref(href)).toBe(href);
});

it('resolves the first raw search param for pre-validation consumers', () => {
  expect(firstSearchParam('1000.50')).toBe('1000.50');
  expect(firstSearchParam(['1000.50', '999'])).toBe('1000.50');
  expect(firstSearchParam(undefined)).toBeUndefined();
  expect(firstSearchParam([])).toBeUndefined();
});
