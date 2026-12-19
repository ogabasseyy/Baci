import { fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { supabase } from '@/lib/supabase';
import { WalletRefundRequest } from './WalletRefundRequest';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));

it('requests a review of a paid order without submitting a cash amount', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValueOnce({
    data: true,
    error: null,
  });
  render(<WalletRefundRequest merchantId="shop" colors={Colors.light} />);
  fireEvent.press(screen.getByRole('button', { name: 'Request refund' }));
  fireEvent.changeText(screen.getByLabelText('Order number'), ' ORD-123 ');
  fireEvent.press(
    screen.getByRole('button', { name: 'Submit refund request' })
  );
  expect(await screen.findByText(/submitted for review/)).toBeTruthy();
  expect(supabase.rpc).toHaveBeenCalledWith('request_order_refund', {
    p_merchant: 'shop',
    p_order: 'ORD-123',
    p_reason: 'other',
  });
});
it('keeps an unknown order open for correction', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValueOnce({
    data: false,
    error: null,
  });
  render(<WalletRefundRequest merchantId="shop" colors={Colors.light} />);
  fireEvent.press(screen.getByRole('button', { name: 'Request refund' }));
  fireEvent.changeText(screen.getByLabelText('Order number'), 'ORD-456');
  fireEvent.press(
    screen.getByRole('button', { name: 'Submit refund request' })
  );
  expect(await screen.findByText(/Check the paid order number/)).toBeTruthy();
  expect(screen.getByDisplayValue('ORD-456')).toBeTruthy();
});
