import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ShareEarn, RefundRequest } from './share-earn';
const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc }) }));
it('keeps refunds separate and shows held commissions', async () => {
  const data = {
    handle: 'ADA',
    pending: 100,
    available: 5000,
    requested: 0,
    paid: 0,
    held: 600,
    gifts: 2,
  };
  rpc.mockResolvedValueOnce({ data }).mockResolvedValueOnce({
    data: { ...data, available: 0, requested: 5000 },
  });
  render(
    <>
      <ShareEarn merchant="shop" />
      <RefundRequest merchant="shop" />
    </>
  );
  expect(await screen.findByText('@ADA')).toBeTruthy();
  expect(screen.getByText(/held/i)).toBeTruthy();
  fireEvent.click(
    screen.getByRole('button', { name: 'Request commission payment' })
  );
  await waitFor(() =>
    expect(rpc).toHaveBeenCalledWith(
      'share_account',
      expect.objectContaining({ p_action: 'request', p_merchant: 'shop' })
    )
  );
  expect(await screen.findByText(/payment requested/)).toBeTruthy();
});

it('requests review against a paid order without requesting a commission', async () => {
  rpc.mockResolvedValueOnce({ data: true });
  render(<RefundRequest merchant="shop" />);
  fireEvent.change(screen.getByLabelText('Order number'), {
    target: { value: 'ORD-123' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Request refund' }));
  expect(await screen.findByText(/submitted for review/)).toBeTruthy();
  expect(rpc).toHaveBeenCalledWith('request_order_refund', {
    p_merchant: 'shop',
    p_order: 'ORD-123',
    p_reason: 'other',
  });
});
