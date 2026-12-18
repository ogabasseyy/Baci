import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { RefundAccount } from './RefundAccount';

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
const mockFetch = jest.fn();
jest.mock('@/lib/storefront-customer-api-client', () => ({
  createStorefrontCustomerApiClient: () => ({ fetchJson: mockFetch }),
}));
it('binds consent and the request to the signed-in wallet user', async () => {
  mockFetch
    .mockResolvedValueOnce({
      state: 'available',
      banks: [{ code: '007', name: 'Bank' }],
    })
    .mockResolvedValueOnce({ state: 'pending' });
  render(<RefundAccount userId="customer" colors={Colors.light} />);
  fireEvent.press(await screen.findByText('Verify refund account'));
  fireEvent.changeText(screen.getByLabelText('Bank'), 'Ban');
  fireEvent.press(screen.getByText('Bank'));
  for (const [label, value] of [
    ['First name', 'Ada'],
    ['Last name', 'Doe'],
    ['Account number', '1234567890'],
    ['BVN', '12345678901'],
  ] as const)
    fireEvent.changeText(screen.getByLabelText(label), value);
  fireEvent.press(screen.getByRole('checkbox'));
  fireEvent.press(screen.getByText('Verify account'));
  expect(await screen.findByText(/Verification pending/)).toBeTruthy();
  expect(mockFetch).toHaveBeenLastCalledWith(
    expect.objectContaining({
      method: 'POST',
      expectedUserId: 'customer',
      includeCsrf: true,
      body: expect.objectContaining({ bank: '007', consent: true }),
    })
  );
  expect(screen.queryByLabelText('BVN')).toBeNull();
});
it('confirms only an approved deposit using the customer session', async () => {
  mockFetch
    .mockResolvedValueOnce({ state: 'verified', tail: '890' })
    .mockResolvedValueOnce({
      items: [
        {
          id: 'deposit',
          amount: 150000,
          state: 'approved',
          date: '2026-12-17',
        },
      ],
    })
    .mockResolvedValueOnce({ state: 'processing' });
  render(<RefundAccount userId="customer" colors={Colors.light} />);
  fireEvent.changeText(
    await screen.findByLabelText('Verified account number'),
    '1234567890'
  );
  fireEvent.changeText(screen.getByLabelText('Wallet PIN'), '1234');
  fireEvent.press(screen.getByText('Confirm refund'));
  expect(await screen.findByText(/Processing/)).toBeTruthy();
  expect(mockFetch).toHaveBeenLastCalledWith(
    expect.objectContaining({
      includeCsrf: true,
      expectedUserId: 'customer',
      body: {
        action: 'confirm',
        id: 'deposit',
        account: '1234567890',
        pin: '1234',
      },
    })
  );
  expect(screen.queryByLabelText('Wallet PIN')).toBeNull();
});
it('binds commission payout consent to the verified account owner', async () => {
  mockFetch
    .mockResolvedValueOnce({
      state: 'verified',
      tail: '890',
      payoutReady: false,
    })
    .mockResolvedValueOnce({ items: [] })
    .mockResolvedValueOnce({
      state: 'verified',
      tail: '890',
      payoutReady: true,
    });
  render(<RefundAccount userId="customer" colors={Colors.light} />);
  fireEvent.changeText(
    await screen.findByLabelText('Confirm payout account number'),
    '1234567890'
  );
  fireEvent.press(screen.getByText('Use for payouts'));
  expect(await screen.findByText(/Ready for commission payouts/)).toBeTruthy();
  expect(mockFetch).toHaveBeenLastCalledWith(
    expect.objectContaining({
      expectedUserId: 'customer',
      includeCsrf: true,
      body: { action: 'payout', account: '1234567890' },
    })
  );
});
it('refreshes a pending account on Wallet focus and shows enrollment without another submission', async () => {
  mockFetch.mockClear();
  mockFetch
    .mockResolvedValueOnce({ state: 'pending' })
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({
      state: 'verified',
      tail: '890',
      payoutReady: false,
    })
    .mockResolvedValueOnce({
      items: [
        {
          id: 'deposit',
          amount: 150000,
          date: '2026-12-17',
          state: 'available',
        },
      ],
    });
  const view = render(
    <RefundAccount userId="customer" colors={Colors.light} />
  );
  expect(await screen.findByText(/Verification pending/)).toBeTruthy();
  const focus = async () => {
    await act(async () => {
      for (const listener of mockFocus) listener();
    });
  };
  await focus();
  expect(screen.getByText(/Verification pending/)).toBeTruthy();
  await focus();
  expect(await screen.findByText('Use for payouts')).toBeTruthy();
  expect(await screen.findByText('Request refund')).toBeTruthy();
  expect(mockFetch.mock.calls.slice(0, 3)).toEqual(
    Array(3).fill([
      {
        path: '/api/storefront/customer/wallet/refund-account',
        expectedUserId: 'customer',
      },
    ])
  );
  view.unmount();
  expect(mockFocus.size).toBe(0);
});
