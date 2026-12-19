import { expect, it } from 'vitest';
import { bankRefundItems, bankRefundView } from './bank-refund';

const deposit = { id: 'deposit', amount: 150000, date: '2026-12-17' };
it('rejects invalid amounts and unknown states in deposit lists', () => {
  for (const item of [
    { ...deposit, state: 'available', amount: -10 },
    { ...deposit, state: 'unknown' },
  ])
    expect(bankRefundItems.safeParse({ items: [item] }).success).toBe(false);
});
it('includes private fields only on confirmation and hides terminal actions', () => {
  for (const state of [
    'available',
    'review',
    'processing',
    'paid',
    'failed',
    'declined',
    'blocked',
  ] as const) {
    const view = bankRefundView({ ...deposit, state }, '1234567890', '1234');
    expect(view.body).toEqual({
      action: state === 'available' ? 'request' : 'check',
      id: 'deposit',
    });
    if (!['available', 'review', 'processing'].includes(state))
      expect(view.label).toBeNull();
  }
  const item = { ...deposit, state: 'approved' as const };
  expect(bankRefundView(item, '1234567890', 'abc1').ready).toBe(false);
  expect(bankRefundView(item, '1234567890', '1234')).toMatchObject({
    ready: true,
    body: {
      action: 'confirm',
      id: 'deposit',
      account: '1234567890',
      pin: '1234',
    },
  });
});
