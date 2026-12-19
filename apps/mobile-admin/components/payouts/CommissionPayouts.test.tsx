import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { apiClient } from '@/lib/api-client';
import { CommissionPayouts } from './CommissionPayouts';

vi.mock('@/lib/api-client', () => ({ apiClient: vi.fn() }));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
const id = '12090001-0000-4000-8000-000000000001';
const item = {
  id,
  state: 'requested',
  handle: 'ADA',
  name: 'Ada',
  amount: 550000,
  bank: '007',
  tail: null,
  orders: [{ id, number: 'ORD-1', amount: 550000 }],
  requestedAt: '2026-12-17T10:00:00Z',
};
it('blocks approval without a verified account and confirms rejection', async () => {
  const api = vi.mocked(apiClient);
  api
    .mockResolvedValueOnce({ items: [item], enabled: true })
    .mockResolvedValueOnce({ state: 'rejected' })
    .mockResolvedValueOnce({ items: [], enabled: true });
  render(<CommissionPayouts />);
  fireEvent.click(screen.getByText('Commission payouts'));
  fireEvent.click(await screen.findByText('Reject'));
  expect(screen.queryByText('Approve & Pay')).toBeNull();
  expect(api).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Confirm rejection'));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(3));
  expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toEqual({
    action: 'reject',
    id,
  });
});

it('explains how to unblock an unfunded Expense Profile without resubmitting', async () => {
  const api = vi.mocked(apiClient).mockClear();
  const queue = { items: [{ ...item, tail: '789' }], enabled: true };
  api
    .mockResolvedValueOnce(queue)
    .mockResolvedValueOnce({ state: 'expense_unavailable' })
    .mockResolvedValueOnce(queue);
  render(<CommissionPayouts />);
  fireEvent.click(screen.getByText('Commission payouts'));
  fireEvent.click(await screen.findByText('Approve & Pay'));
  expect(screen.getByText(/Expense Profile/)).toBeTruthy();
  fireEvent.click(screen.getByText('Confirm payment'));
  expect(await screen.findByText(/No transfer was sent/)).toBeTruthy();
  expect(api).toHaveBeenCalledTimes(3);
});
