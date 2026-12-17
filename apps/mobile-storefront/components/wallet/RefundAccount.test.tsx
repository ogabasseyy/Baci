import { fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { RefundAccount } from './RefundAccount';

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
