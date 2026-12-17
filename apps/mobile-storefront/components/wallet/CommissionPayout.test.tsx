import { fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { supabase } from '@/lib/supabase';
import { CommissionPayout } from './CommissionPayout';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('@/hooks/use-refetch-on-refocus', () => ({
  useRefetchOnRefocus: jest.fn(),
}));
const rpc = supabase.rpc as jest.Mock;
const balance = {
  handle: 'ADA',
  available: 5000,
  requested: 0,
  paid: 0,
  held: 100,
  pending: 200,
};
beforeEach(() => {
  rpc.mockReset();
});
it('only requests commissions on tap, without an order or wallet deposit', async () => {
  rpc.mockResolvedValueOnce({ data: balance }).mockResolvedValueOnce({
    data: { ...balance, available: 0, requested: 5000 },
  });
  render(<CommissionPayout merchantId="shop" colors={Colors.light} />);
  const button = await screen.findByRole('button', { name: 'Request payout' });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith('share_account', {
    p_merchant: 'shop',
    p_action: 'read',
    p_handle: null,
  });
  fireEvent.press(button);
  expect(await screen.findByText(/Payout requested/)).toBeTruthy();
  expect(rpc).toHaveBeenLastCalledWith('share_account', {
    p_merchant: 'shop',
    p_action: 'request',
    p_handle: null,
  });
  expect(screen.getByRole('button', { name: 'Request payout' })).toBeDisabled();
});
it('does not count pending or held commissions towards the minimum', async () => {
  rpc.mockResolvedValueOnce({ data: { ...balance, available: 4999 } });
  render(<CommissionPayout merchantId="shop" colors={Colors.light} />);
  const button = await screen.findByRole('button', { name: 'Request payout' });
  expect(button).toBeDisabled();
  fireEvent.press(button);
  expect(rpc).toHaveBeenCalledTimes(1);
});
it('does not report a failed request as paid', async () => {
  rpc
    .mockResolvedValueOnce({ data: balance })
    .mockResolvedValueOnce({ error: { message: 'commission_minimum' } });
  render(<CommissionPayout merchantId="shop" colors={Colors.light} />);
  fireEvent.press(await screen.findByText('Request payout'));
  expect(await screen.findByText(/Could not confirm/)).toBeTruthy();
  expect(screen.queryByText(/Payout requested/)).toBeNull();
});
