import { bankRefundPath } from '@baci/shared/schemas';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { BankRefunds } from './BankRefunds';

const mockFetch = jest.fn();
const mockFocus = new Set<() => void>();
const mockNavigation = {
  addListener: (event: string, listener: () => void) => {
    if (event === 'focus') mockFocus.add(listener);
    return () => {
      mockFocus.delete(listener);
    };
  },
};
jest.mock('expo-router', () => ({ useNavigation: () => mockNavigation }));
jest.mock('@/lib/storefront-customer-api-client', () => ({
  createStorefrontCustomerApiClient: () => ({ fetchJson: mockFetch }),
}));
beforeEach(() => {
  mockFetch.mockReset();
});
const read = { path: bankRefundPath, expectedUserId: 'customer' };
const post = { ...read, method: 'POST', includeCsrf: true };
const account = '1234567890';
const pin = '1234';
function list(state: string) {
  return {
    items: [{ id: 'deposit', state, date: '2026-12-17', amount: 150000 }],
  };
}
async function mount(initial: object) {
  mockFetch.mockResolvedValueOnce(initial);
  const view = render(<BankRefunds userId="customer" colors={Colors.light} />);
  await act(async () => {});
  return view;
}
async function focus() {
  await act(async () => {
    for (const listener of mockFocus) listener();
  });
}
function enter(number: string, code: string) {
  fireEvent.changeText(
    screen.getByLabelText('Verified account number'),
    number
  );
  fireEvent.changeText(screen.getByLabelText('Wallet PIN'), code);
  fireEvent.press(screen.getByText('Confirm refund'));
}
it('loads a new deposit after returning to an empty Wallet and refreshes the same deposit after review', async () => {
  const view = await mount({ items: [] });
  expect(screen.queryByText('Request refund')).toBeNull();
  mockFetch
    .mockResolvedValueOnce(list('available'))
    .mockResolvedValueOnce({ state: 'review' })
    .mockResolvedValueOnce(list('approved'));
  await focus();
  expect(mockFetch).toHaveBeenCalledTimes(2);
  expect(mockFetch).toHaveBeenLastCalledWith(read);
  fireEvent.press(screen.getByText('Request refund'));
  expect(await screen.findByText(/Under review/)).toBeTruthy();
  expect(mockFetch).toHaveBeenLastCalledWith({
    ...post,
    body: { id: 'deposit', action: 'request' },
  });
  await focus();
  expect(screen.getByText('Confirm refund')).toBeTruthy();
  view.unmount();
  expect(mockFocus.size).toBe(0);
});
it('ignores a slow earlier refresh and keeps the last successful list when offline', async () => {
  await mount(list('review'));
  let finish: (value: object) => void = () => {};
  mockFetch
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    )
    .mockResolvedValueOnce(list('paid'))
    .mockRejectedValueOnce(new Error('offline'));
  await focus();
  await focus();
  await act(async () => finish(list('approved')));
  await focus();
  expect(screen.getByText('Refund paid')).toBeTruthy();
  expect(screen.queryByText('Confirm refund')).toBeNull();
});
it('does not submit malformed account numbers or PINs', async () => {
  await mount(list('approved'));
  enter('123', pin);
  enter('123456789x', pin);
  enter(account, '123');
  enter(account, '1x34');
  expect(mockFetch).toHaveBeenCalledTimes(1);
});
it('checks an in-flight refund without resending the account or PIN', async () => {
  await mount(list('approved'));
  mockFetch
    .mockResolvedValueOnce({ state: 'processing' })
    .mockResolvedValueOnce({ state: 'paid' });
  enter(account, pin);
  expect(await screen.findByText(/Processing/)).toBeTruthy();
  expect(mockFetch).toHaveBeenLastCalledWith({
    ...post,
    body: { action: 'confirm', id: 'deposit', account, pin },
  });
  expect(screen.queryByLabelText('Wallet PIN')).toBeNull();
  fireEvent.press(screen.getByText('Check status'));
  expect(await screen.findByText('Refund paid')).toBeTruthy();
  expect(mockFetch).toHaveBeenLastCalledWith({
    ...post,
    body: { action: 'check', id: 'deposit' },
  });
  expect(screen.queryByText('Check status')).toBeNull();
});
it.each([
  'blocked',
  'offline',
  'invalid',
])('clears sensitive inputs on a %s response', async (mode) => {
  await mount(list('approved'));
  if (mode === 'offline') mockFetch.mockRejectedValueOnce(new Error('offline'));
  else mockFetch.mockResolvedValueOnce({ state: mode });
  enter(account, pin);
  expect(
    await screen.findByText(
      mode === 'blocked' ? /Check your account/ : /Unable to confirm/
    )
  ).toBeTruthy();
  for (const field of ['Wallet PIN', 'Verified account number'])
    expect(screen.getByLabelText(field).props.value).toBe('');
  fireEvent.press(screen.getByText('Confirm refund'));
  expect(mockFetch).toHaveBeenCalledTimes(2);
});
it('keeps a paid refresh when an older status check finishes late', async () => {
  await mount(list('processing'));
  let finish: (value: object) => void = () => {};
  mockFetch
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    )
    .mockResolvedValueOnce(list('paid'));
  fireEvent.press(screen.getByText('Check status'));
  await focus();
  expect(screen.getByText('Refund paid')).toBeTruthy();
  await act(async () => finish({ state: 'processing' }));
  expect(screen.getByText('Refund paid')).toBeTruthy();
});
