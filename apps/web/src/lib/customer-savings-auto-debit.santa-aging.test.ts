import { expect, it, vi } from 'vitest';
import { chargeDueCustomerSavingsGoals } from './customer-savings-auto-debit';
import {
  baseDueGoal,
  createAutoDebitSupabase,
} from './customer-savings-auto-debit.test-utils';
import type { SavingsAutoDebitDatabaseClient } from './customer-savings-auto-debit-types';

const sweepRpc = 'retire_expired_prior_day_santa_debits';

it('sweeps old Santa preparations without selecting a due goal or charging a card', async () => {
  const { supabase } = createAutoDebitSupabase({ goals: [] });
  const chargeAuthorizationFn = vi.fn();
  const read = supabase.rpc.getMockImplementation();
  if (!read) throw new Error('RPC fixture is missing');
  supabase.rpc.mockImplementation((name, args) =>
    name === sweepRpc
      ? Promise.resolve({ data: 1, error: null })
      : read(name, args)
  );

  await expect(
    chargeDueCustomerSavingsGoals({
      chargeAuthorizationFn,
      supabase: supabase as unknown as SavingsAutoDebitDatabaseClient,
    })
  ).resolves.toEqual({
    errored: 0,
    failed: 0,
    processed: 0,
    results: [],
    skipped: 0,
  });
  expect(supabase.rpc).toHaveBeenCalledExactlyOnceWith(sweepRpc);
  expect(chargeAuthorizationFn).not.toHaveBeenCalled();
});

it('reports an aging sweep failure without holding back ordinary savings', async () => {
  const { supabase } = createAutoDebitSupabase({ goals: [baseDueGoal] });
  const chargeAuthorizationFn = vi
    .fn()
    .mockResolvedValue({ success: true, data: { status: 'success' } });
  const read = supabase.rpc.getMockImplementation();
  if (!read) throw new Error('RPC fixture is missing');
  supabase.rpc.mockImplementation((name, args) =>
    name === sweepRpc
      ? Promise.resolve({
          data: null,
          error: { message: 'Temporary database failure' },
        })
      : read(name, args)
  );

  await expect(
    chargeDueCustomerSavingsGoals({
      now: new Date('2026-05-22T11:00:00Z'),
      supabase: supabase as unknown as SavingsAutoDebitDatabaseClient,
      creditWalletTopUpFn: vi.fn(),
      chargeAuthorizationFn,
      loadSavedPaymentMethodFn: vi.fn().mockResolvedValue({
        authorization_code: 'AUTH_test',
        provider_customer_email: 'qa@example.invalid',
      }),
    })
  ).resolves.toMatchObject({
    errored: 0,
    failed: 0,
    processed: 1,
    santaPreparationSweepFailed: true,
  });
  expect(chargeAuthorizationFn).toHaveBeenCalledOnce();
});
