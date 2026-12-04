import { expect, it, vi } from 'vitest';
import { chargeDueCustomerSavingsGoals } from './customer-savings-auto-debit';
import {
  baseDueGoal,
  createAutoDebitSupabase,
} from './customer-savings-auto-debit.test-utils';
import type { SavingsAutoDebitDatabaseClient } from './customer-savings-auto-debit-types';

const goal = {
  ...baseDueGoal,
  start_date: '2026-12-07',
  maturity_date: '2026-12-25',
  metadata: { santaSavingsTargetPercent: 80 },
};
const now = new Date('2026-12-25T10:00:00Z');
const open = { data: '2026-12-25T23:00:00Z', error: null };
const releaseRpc = 'cancel_unsent_santa_savings_auto_debit';

it.each([
  { data: null, error: { message: 'transient database failure' } },
  { data: 'infinity', error: null },
])('retries a proven unsent attempt once after a failed final cutoff', async (finalCutoff) => {
  let claimed = false;
  let contribution: string | null = null;
  const readSantaCutoff = vi
    .fn()
    .mockResolvedValue(open)
    .mockResolvedValueOnce(open)
    .mockResolvedValueOnce(finalCutoff);
  const fixture = createAutoDebitSupabase({
    goals: [goal],
    readSantaCutoff,
    readExistingContribution: () =>
      contribution ? { id: contribution, status: 'processing' } : null,
  });
  let attempt = 0;
  fixture.transactionInsert.mockImplementation(() => ({
    select: vi.fn().mockReturnValue({
      single: vi.fn(async () => {
        if (claimed)
          return { data: null, error: { message: 'duplicate reference' } };
        claimed = true;
        attempt++;
        return { data: { id: `txn-${attempt}` }, error: null };
      }),
    }),
  }));
  fixture.contributionInsert.mockImplementation(() => ({
    select: vi.fn().mockReturnValue({
      single: vi.fn(async () => {
        contribution = `contribution-${attempt}`;
        return { data: { id: contribution }, error: null };
      }),
    }),
  }));
  const query = fixture.supabase.rpc.getMockImplementation();
  fixture.supabase.rpc.mockImplementation((name) => {
    if (name !== releaseRpc)
      return query?.(name) ?? Promise.resolve({ data: null, error: null });
    claimed = false;
    contribution = null;
    return Promise.resolve({ data: true, error: null });
  });
  const chargeAuthorizationFn = vi
    .fn()
    .mockRejectedValue(new Error('Provider outcome unknown'));
  const run = () =>
    chargeDueCustomerSavingsGoals({
      supabase: fixture.supabase as unknown as SavingsAutoDebitDatabaseClient,
      chargeAuthorizationFn,
      loadSavedPaymentMethodFn: vi.fn().mockResolvedValue({
        authorization_code: 'AUTH_test',
        provider_customer_email: 'qa@example.invalid',
      }),
      now,
      readExecutionTime: () => now,
    });

  await expect(run()).resolves.toMatchObject({ errored: 1, processed: 0 });
  expect(chargeAuthorizationFn).not.toHaveBeenCalled();
  const reference = 'SVG-111111111111-2026-12-25';
  expect(fixture.supabase.rpc).toHaveBeenCalledWith(releaseRpc, {
    p_merchant_id: goal.merchant_id,
    p_goal_id: goal.id,
    p_transaction_id: 'txn-1',
    p_contribution_id: 'contribution-1',
    p_idempotency_key: `savings:${goal.id}:2026-12-25`,
    p_gateway_reference: reference,
    p_retryable: true,
  });

  await Promise.all([run(), run()]);
  expect(chargeAuthorizationFn).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ reference })
  );
  expect(readSantaCutoff).toHaveBeenCalledTimes(5);
  await expect(run()).resolves.toMatchObject({ skipped: 1, processed: 0 });
  expect(chargeAuthorizationFn).toHaveBeenCalledOnce();
  expect(
    fixture.supabase.rpc.mock.calls.filter(([name]) => name === releaseRpc)
  ).toHaveLength(1);
});
