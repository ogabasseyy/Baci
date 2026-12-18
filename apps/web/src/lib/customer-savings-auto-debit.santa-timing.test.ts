import { expect, it, vi } from 'vitest';
import { chargeDueCustomerSavingsGoals } from './customer-savings-auto-debit';
import {
  createAutoDebitSupabase,
  preparedSantaDebit,
  santaDebitTestGoal,
} from './customer-savings-auto-debit.test-utils';
import type { SavingsAutoDebitDatabaseClient } from './customer-savings-auto-debit-types';

const santaGoal = {
  ...santaDebitTestGoal,
  preferred_debit_time: '00:00:00',
  metadata: { santaSavingsTargetPercent: 90 },
};
const cutoff = '2026-12-25T23:00:00Z';
const prepareRpc = 'prepare_santa_savings_auto_debit';
const transitionRpc = 'transition_santa_savings_auto_debit';

it('skips a Santa run that crosses midnight while loading the saved card', async () => {
  const now = new Date('2026-12-25T22:59:59.999Z');
  const readExecutionTime = vi.fn(() => now);
  const { supabase, transactionInsert, contributionInsert } =
    createAutoDebitSupabase({
      goals: [santaGoal],
    });
  const chargeAuthorizationFn = vi.fn();
  const result = await chargeDueCustomerSavingsGoals({
    chargeAuthorizationFn,
    loadSavedPaymentMethodFn: vi.fn().mockImplementation(async () => {
      readExecutionTime.mockReturnValue(new Date('2026-12-25T23:00:00.000Z'));
      return {
        authorization_code: 'AUTH_test',
        provider_customer_email: 'qa@example.invalid',
      };
    }),
    now,
    readExecutionTime,
    supabase: supabase as unknown as SavingsAutoDebitDatabaseClient,
  });

  expect(result).toMatchObject({ processed: 0, skipped: 1, failed: 0 });
  expect(chargeAuthorizationFn).not.toHaveBeenCalled();
  expect(transactionInsert).not.toHaveBeenCalled();
  expect(contributionInsert).not.toHaveBeenCalled();
});

it('cancels prepared rows when a Santa run crosses midnight during the inserts', async () => {
  const now = new Date('2026-12-25T22:59:59.999Z');
  const readExecutionTime = vi.fn(() => now);
  const { supabase } = createAutoDebitSupabase({
    goals: [santaGoal],
  });
  const rpc = supabase.rpc.getMockImplementation();
  if (!rpc) throw new Error('Missing RPC fixture');
  supabase.rpc.mockImplementation((name, args) => {
    if (name === prepareRpc)
      readExecutionTime.mockReturnValue(new Date('2026-12-25T23:00:00.000Z'));
    return rpc(name, args);
  });
  const chargeAuthorizationFn = vi.fn();
  const result = await chargeDueCustomerSavingsGoals({
    chargeAuthorizationFn,
    loadSavedPaymentMethodFn: vi.fn().mockResolvedValue({
      authorization_code: 'AUTH_test',
      provider_customer_email: 'qa@example.invalid',
    }),
    now,
    readExecutionTime,
    supabase: supabase as unknown as SavingsAutoDebitDatabaseClient,
  });
  expect(result).toMatchObject({ processed: 0, skipped: 1, failed: 0 });
  expect(chargeAuthorizationFn).not.toHaveBeenCalled();
  expect(supabase.rpc).toHaveBeenCalledWith(
    transitionRpc,
    expect.objectContaining({
      p_transaction_id: preparedSantaDebit.transactionId,
      p_contribution_id: preparedSantaDebit.contributionId,
      p_action: 'cancel',
    })
  );
});

it('settles an authorized Santa debit whose provider response arrives after cutoff', async () => {
  const start = new Date('2026-12-25T22:59:59Z');
  const readExecutionTime = vi.fn(() => start);
  const { supabase } = createAutoDebitSupabase({ goals: [santaDebitTestGoal] });
  const chargeAuthorizationFn = vi.fn().mockImplementation(async () => {
    readExecutionTime.mockReturnValue(new Date(cutoff));
    return { success: true as const, data: { status: 'success' } };
  });
  const creditWalletTopUpFn = vi.fn();
  await expect(
    chargeDueCustomerSavingsGoals({
      now: start,
      readExecutionTime,
      chargeAuthorizationFn,
      creditWalletTopUpFn,
      loadSavedPaymentMethodFn: vi.fn().mockResolvedValue({
        authorization_code: 'AUTH_test',
        provider_customer_email: 'qa@example.invalid',
      }),
      supabase: supabase as unknown as SavingsAutoDebitDatabaseClient,
    })
  ).resolves.toMatchObject({ errored: 0, processed: 1 });
  expect(chargeAuthorizationFn).toHaveBeenCalledOnce();
  expect(creditWalletTopUpFn).toHaveBeenCalledOnce();
  expect(supabase.rpc).toHaveBeenCalledWith(
    'allocate_customer_savings_contribution',
    expect.objectContaining({ p_goal_id: santaDebitTestGoal.id })
  );
  expect(supabase.rpc).not.toHaveBeenCalledWith(
    transitionRpc,
    expect.objectContaining({ p_action: 'cancel_authorized' })
  );
});
