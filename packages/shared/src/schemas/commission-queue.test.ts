import { expect, it, vi } from 'vitest';
import {
  type CommissionRow,
  commissionCommand,
  commissionText,
  loadCommissions,
} from './commission-queue';

const item: CommissionRow = {
  id: 'e648eb14-928a-427b-9719-b105f6d4b8b4',
  name: 'Ada',
  handle: 'ADA',
  amount: 650000,
  requestedAt: '2026-12-17T12:00:00Z',
  state: 'requested',
  bank: 'Bank',
  tail: '789',
  orders: [{ number: 'TEST', amount: 650000 }],
};
it('sends the displayed kobo amount only for approval', () => {
  expect(commissionCommand(item, 'approve')).toEqual({
    action: 'approve',
    id: item.id,
    amount: 650000,
  });
  for (const action of ['check', 'reject'] as const)
    expect(commissionCommand(item, action)).toEqual({ action, id: item.id });
  expect(commissionText(item).destination).toBe('Bank •••789');
  expect(commissionText({ ...item, state: 'processing' }).reference).toBe(
    `commission-${item.id}`
  );
});
it('refreshes the queue after an uncertain approval without retrying it', async () => {
  const queue = { enabled: true, items: [{ ...item, state: 'processing' }] };
  const call = vi
    .fn()
    .mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValueOnce(queue);
  const result = await loadCommissions(call, { action: 'approve', item });
  expect(call.mock.calls).toEqual([[commissionCommand(item, 'approve')], []]);
  expect(result.notice).toMatch(/unconfirmed/);
  expect(result.queue).toEqual(queue);
});
it('does not present a malformed queue as empty', async () => {
  const result = await loadCommissions(async () => ({
    enabled: true,
    items: [{ ...item, amount: 0.5 }],
  }));
  expect(result.queue).toBeNull();
  expect(result.notice).toMatch(/Unable to load/);
});
