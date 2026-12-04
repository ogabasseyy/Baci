import { describe, expect, it, vi } from 'vitest';
import { chargeDueCustomerSavingsGoals } from './customer-savings-auto-debit';
import {
  baseDueGoal,
  createAutoDebitSupabase,
  createChain,
  preparedSantaDebit,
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
  const cutoffRpc = 'get_santa_savings_auto_debit_cutoff';
  const prepareRpc = 'prepare_santa_savings_auto_debit';
  const transitionRpc = 'transition_santa_savings_auto_debit';
  const card = {
    authorization_code: 'AUTH_test',
    provider_customer_email: 'qa@example.invalid',
  };
  const cutoff = '2026-12-25T11:00:00+00:00';
  const beforeCutoff = new Date('2026-12-25T10:59:59.999Z');

  it('keeps consent maturity even when the live campaign would allow a later debit', async () => {
    const goalQuery = createChain({ data: [santaGoal], error: null });
    const readSantaCutoff = vi
      .fn()
      .mockResolvedValue({ data: '2026-12-27T23:00:00Z', error: null });
    const { supabase } = createAutoDebitSupabase({ readSantaCutoff });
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
    expect(result).toMatchObject({
      processed: 0,
      skipped: 1,
      results: [
        {
          goalId: santaGoal.id,
          idempotencyKey: '',
          reference: '',
          reason: 'not_due',
          status: 'skipped',
        },
      ],
    });
    expect(supabase.rpc).not.toHaveBeenCalledWith(cutoffRpc, expect.anything());
    expect(supabase.rpc).not.toHaveBeenCalledWith(
      prepareRpc,
      expect.anything()
    );
    expect(chargeAuthorizationFn).not.toHaveBeenCalled();
  });

  it('skips without preparing a debit while the campaign gate is disabled', async () => {
    const { supabase, transactionInsert, contributionInsert } =
      createAutoDebitSupabase({
        goals: [santaGoal],
        readSantaCutoff: async () => ({ data: null, error: null }),
      });
    const chargeAuthorizationFn = vi.fn();

    const result = await chargeDueCustomerSavingsGoals({
      chargeAuthorizationFn,
      loadSavedPaymentMethodFn: vi.fn().mockResolvedValue(card),
      now: beforeCutoff,
      readExecutionTime: () => beforeCutoff,
      supabase: supabase as unknown as SavingsAutoDebitDatabaseClient,
    });

    expect(result).toMatchObject({
      processed: 0,
      skipped: 1,
      errored: 0,
      results: [
        {
          goalId: santaGoal.id,
          idempotencyKey: '',
          reference: '',
          reason: 'not_due',
          status: 'skipped',
        },
      ],
    });
    expect(supabase.rpc).toHaveBeenCalledWith(cutoffRpc, {
      p_goal_id: santaGoal.id,
      p_merchant_id: santaGoal.merchant_id,
    });
    expect(transactionInsert).not.toHaveBeenCalled();
    expect(contributionInsert).not.toHaveBeenCalled();
    expect(chargeAuthorizationFn).not.toHaveBeenCalled();
  });

  it('reports a failed cutoff read without interrupting ordinary savings', async () => {
    const ordinaryGoal = {
      ...baseDueGoal,
      id: '22222222-2222-4222-8222-222222222222',
      start_date: santaGoal.start_date,
      maturity_date: santaGoal.maturity_date,
    };
    const { supabase, transactionInsert, contributionInsert } =
      createAutoDebitSupabase({
        goals: [santaGoal, ordinaryGoal],
        readSantaCutoff: async () => ({
          data: null,
          error: { message: 'database unavailable' },
        }),
      });
    const chargeAuthorizationFn = vi.fn().mockResolvedValue({
      success: true,
      data: { status: 'success' },
    });

    const result = await chargeDueCustomerSavingsGoals({
      chargeAuthorizationFn,
      creditWalletTopUpFn: vi.fn(),
      loadSavedPaymentMethodFn: vi.fn().mockResolvedValue(card),
      now: beforeCutoff,
      readExecutionTime: () => beforeCutoff,
      supabase: supabase as unknown as SavingsAutoDebitDatabaseClient,
    });

    expect(result).toMatchObject({
      processed: 1,
      errored: 1,
      skipped: 0,
      results: [
        {
          goalId: santaGoal.id,
          reason: 'Could not verify the Santa Savings debit cutoff',
          status: 'failed',
        },
        { goalId: ordinaryGoal.id, status: 'charged' },
      ],
    });
    expect(transactionInsert).toHaveBeenCalledOnce();
    expect(contributionInsert).toHaveBeenCalledOnce();
    expect(chargeAuthorizationFn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ goal_id: ordinaryGoal.id }),
      })
    );
  });

  it('dispatches a debit only after both live Santa gates pass', async () => {
    const readSantaCutoff = vi
      .fn()
      .mockResolvedValue({ data: cutoff, error: null });
    const { supabase, transactionUpdate, contributionUpdate } =
      createAutoDebitSupabase({
        goals: [santaGoal],
        readSantaCutoff,
      });
    const chargeAuthorizationFn = vi.fn().mockResolvedValue({
      success: true,
      data: { status: 'failed', gateway_response: 'Test card declined' },
    });

    const result = await chargeDueCustomerSavingsGoals({
      chargeAuthorizationFn,
      loadSavedPaymentMethodFn: vi.fn().mockResolvedValue(card),
      now: beforeCutoff,
      readExecutionTime: () => beforeCutoff,
      supabase: supabase as unknown as SavingsAutoDebitDatabaseClient,
    });

    expect(readSantaCutoff).toHaveBeenCalledTimes(2);
    expect(readSantaCutoff).toHaveBeenCalledBefore(chargeAuthorizationFn);
    expect(chargeAuthorizationFn).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ processed: 0, failed: 1, skipped: 0 });
    expect(transactionUpdate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status: 'failed' })
    );
    expect(contributionUpdate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status: 'failed' })
    );
  });

  it('voids unsent rows at the exact cutoff even on the same Lagos day', async () => {
    const readExecutionTime = vi.fn(() => beforeCutoff);
    const readSantaCutoff = vi
      .fn()
      .mockResolvedValueOnce({ data: cutoff, error: null })
      .mockImplementationOnce(async () => {
        readExecutionTime.mockReturnValue(new Date(cutoff));
        return { data: cutoff, error: null };
      });
    const { supabase } = createAutoDebitSupabase({
      goals: [santaGoal],
      readSantaCutoff,
    });
    const chargeAuthorizationFn = vi.fn();

    const result = await chargeDueCustomerSavingsGoals({
      chargeAuthorizationFn,
      loadSavedPaymentMethodFn: vi.fn().mockResolvedValue(card),
      now: beforeCutoff,
      readExecutionTime,
      supabase: supabase as unknown as SavingsAutoDebitDatabaseClient,
    });

    expect(readSantaCutoff).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      processed: 0,
      skipped: 1,
      errored: 0,
      results: [
        {
          goalId: santaGoal.id,
          idempotencyKey: `savings:${santaGoal.id}:2026-12-25`,
          reference: 'SVG-111111111111-2026-12-25',
          reason: 'not_due',
          status: 'skipped',
        },
      ],
    });
    expect(supabase.rpc).toHaveBeenCalledWith(
      transitionRpc,
      expect.objectContaining({ p_action: 'cancel' })
    );
    expect(chargeAuthorizationFn).not.toHaveBeenCalled();
  });

  it.each([
    { data: null, error: null, skipped: 1 },
    { data: null, error: { message: 'database unavailable' }, skipped: 0 },
    { data: 'infinity', error: null, skipped: 0 },
  ])('keeps the provider untouched if the final gate returns $data or $error', async ({
    data,
    error,
    skipped,
  }) => {
    const readSantaCutoff = vi
      .fn()
      .mockResolvedValueOnce({ data: cutoff, error: null })
      .mockResolvedValueOnce({ data, error });
    const { supabase } = createAutoDebitSupabase({
      goals: [santaGoal],
      readSantaCutoff,
    });
    const chargeAuthorizationFn = vi.fn();

    const result = await chargeDueCustomerSavingsGoals({
      chargeAuthorizationFn,
      loadSavedPaymentMethodFn: vi.fn().mockResolvedValue(card),
      now: beforeCutoff,
      readExecutionTime: () => beforeCutoff,
      supabase: supabase as unknown as SavingsAutoDebitDatabaseClient,
    });

    expect(readSantaCutoff).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      processed: 0,
      skipped,
      errored: 1 - skipped,
    });
    expect(supabase.rpc).toHaveBeenCalledWith(
      transitionRpc,
      expect.objectContaining({
        p_action: skipped === 0 ? 'release' : 'cancel',
      })
    );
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
});
