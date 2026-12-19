import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CommissionPayouts } from './commission-payouts';

vi.mock('@/lib/csrf', () => ({ buildCsrfHeaders: () => ({}) }));
const id = '12090001-0000-4000-8000-000000000001';
const item = {
  id,
  state: 'requested',
  handle: 'ADA',
  name: 'Ada',
  amount: 550000,
  bank: '007',
  tail: '789',
  orders: [{ id, number: 'ORD-1', amount: 550000 }],
  requestedAt: '2026-12-17T10:00:00Z',
};
it('requires confirmation before submitting the reviewed payout', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ items: [item], enabled: true }))
    .mockResolvedValueOnce(Response.json({ state: 'processing' }))
    .mockResolvedValueOnce(
      Response.json({
        items: [{ ...item, state: 'processing' }],
        enabled: true,
      })
    );
  vi.stubGlobal('fetch', fetch);
  render(<CommissionPayouts />);
  fireEvent.click(screen.getByText('Commission payouts'));
  fireEvent.click(await screen.findByText('Approve & Pay'));
  expect(screen.getByText(/Expense Profile/)).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Confirm payment'));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    action: 'approve',
    id,
    amount: 550000,
  });
  expect(await screen.findByText('Check status')).toBeTruthy();
  vi.unstubAllGlobals();
});
