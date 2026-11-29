import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  backoffMinutes,
  isTerminalCaptureHoldError,
  isTerminalTransactionError,
  MAX_CONFIRM_ATTEMPTS,
  needsRetainedGiglShipping,
  recordConfirmFailure,
} from './order-account-confirm-retry';

function client() {
  const updates: Record<string, unknown>[] = [];
  const chain: Record<string, unknown> = {};
  Object.assign(chain, {
    update: (values: Record<string, unknown>) => {
      updates.push(values);
      return chain;
    },
    eq: () => chain,
    // biome-ignore lint/suspicious/noThenProperty: thenable query double
    then: (resolve: (v: unknown) => unknown) => resolve({ error: null }),
  });
  return { supabase: { from: () => chain } as never, updates };
}

describe('order-account-confirm-retry', () => {
  it('doubles the delay and caps it at an hour', () => {
    expect([1, 2, 3, 4, 7, 20].map(backoffMinutes)).toEqual([
      1, 2, 4, 8, 60, 60,
    ]);
  });

  it('classifies deterministic refusals only', () => {
    expect(isTerminalTransactionError('order_not_found')).toBe(true);
    expect(isTerminalTransactionError('connection reset')).toBe(false);
    expect(isTerminalTransactionError(undefined)).toBe(false);
    expect(
      isTerminalCaptureHoldError(
        new Error('redvault_capture_transaction_mismatch')
      )
    ).toBe(true);
    expect(isTerminalCaptureHoldError(new Error('timeout'))).toBe(false);
    expect(isTerminalCaptureHoldError(null)).toBe(false);
  });

  it('schedules a retry below the cap', async () => {
    const { supabase, updates } = client();
    const now = new Date('2026-11-28T10:00:00.000Z');
    await expect(
      recordConfirmFailure(supabase, { id: 'r', attempts: 2 }, 'boom', now)
    ).resolves.toBe('retry');
    expect(updates[0]).toMatchObject({
      attempts: 3,
      last_error: 'boom',
      next_attempt_at: '2026-11-28T10:04:00.000Z',
    });
    expect(updates[0]).not.toHaveProperty('status');
  });

  it('moves to review at the cap', async () => {
    const { supabase, updates } = client();
    await expect(
      recordConfirmFailure(
        supabase,
        { id: 'r', attempts: MAX_CONFIRM_ATTEMPTS - 1 },
        'boom'
      )
    ).resolves.toBe('review');
    expect(updates[0]).toMatchObject({ status: 'review' });
  });
});

describe('needsRetainedGiglShipping', () => {
  it('flags a GIGL order whose shipping is prepaid at checkout', () => {
    expect(
      needsRetainedGiglShipping({
        shipping_provider: ' gigl ',
        shipping_funding_source: 'customer_checkout',
        shipping_platform_retained_amount: '2500.00',
      })
    ).toBe(true);
  });

  it.each([
    ['wallet-funded GIGL', 'GIGL', 'merchant_wallet', 0],
    ['nothing retained', 'GIGL', 'customer_checkout', 0],
    ['another carrier', 'Topship', 'customer_checkout', 2500],
    ['no funding stamp', 'GIGL', null, null],
  ])('does not flag %s', (_label, provider, source, retained) => {
    expect(
      needsRetainedGiglShipping({
        shipping_provider: provider,
        shipping_funding_source: source,
        shipping_platform_retained_amount: retained,
      })
    ).toBe(false);
  });
});
