import { describe, expect, it, vi } from 'vitest';
import { chargeDueCustomerSavingsGoals } from './customer-savings-auto-debit';
import {
  baseDueGoal,
  createAutoDebitSupabase,
  createChain,
} from './customer-savings-auto-debit.test-utils';
import type {
  DueSavingsGoalRow,
  SavingsAutoDebitDatabaseClient,
} from './customer-savings-auto-debit-types';

describe('chargeDueCustomerSavingsGoals Santa deadline', () => {
  const santaGoal: DueSavingsGoalRow = {
    ...baseDueGoal,
    start_date: '2026-12-07',
    maturity_date: '2026-12-25',
    preferred_debit_time: '00:00:00',
    metadata: { santaSavingsTargetPercent: 90 },
  };

  it('selects campaign metadata and skips expired Santa goals', async () => {
    const goalQuery = createChain({ data: [santaGoal], error: null });
    const { supabase, transactionInsert } = createAutoDebitSupabase();
    supabase.from.mockReturnValueOnce(goalQuery);
    const chargeAuthorizationFn = vi.fn();
    const result = await chargeDueCustomerSavingsGoals({
      chargeAuthorizationFn,
      now: new Date('2026-12-25T23:00:00.000Z'),
      supabase: supabase as unknown as SavingsAutoDebitDatabaseClient,
    });

    expect(goalQuery.select).toHaveBeenCalledWith(
      expect.stringMatching(/\bmetadata\b/)
    );
    expect(result).toMatchObject({ processed: 0, skipped: 1 });
    expect(transactionInsert).not.toHaveBeenCalled();
    expect(chargeAuthorizationFn).not.toHaveBeenCalled();
  });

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
    const {
      supabase,
      transactionInsert,
      transactionUpdateEq,
      contributionUpdateEq,
    } = createAutoDebitSupabase({ goals: [santaGoal] });
    const insertResult = transactionInsert();
    transactionInsert.mockImplementationOnce(() => {
      readExecutionTime.mockReturnValue(new Date('2026-12-25T23:00:00.000Z'));
      return insertResult;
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
    expect(transactionUpdateEq).toHaveBeenCalledWith('id', 'txn-1');
    expect(contributionUpdateEq).toHaveBeenCalledWith('id', 'contribution-1');
  });
});
