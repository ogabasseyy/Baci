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
const cutoff = '2026-12-25T23:00:00Z';
const open = { data: cutoff, error: null };
const prepareRpc = 'prepare_santa_savings_auto_debit';
const transitionRpc = 'transition_santa_savings_auto_debit';
const dispatchReceipt = '80000000-0000-4000-8000-000000000003';
const failure = {
  data: null,
  error: { message: 'temporary database failure' },
};
const unchanged = { data: { outcome: 'unchanged' }, error: null };
const cancelled = { data: { outcome: 'cancelled' }, error: null };
const rowIds = {
  transactionId: '80000000-0000-4000-8000-000000000001',
  contributionId: '80000000-0000-4000-8000-000000000002',
};

it.each([
  { finalCutoff: failure },
  { finalCutoff: { data: 'infinity', error: null } },
])('recovers a failed cleanup only after lease expiry and authorizes one retry', async ({
  finalCutoff,
}) => {
  let state: 'prepared' | 'dispatch_authorized' | null = null;
  let expired = false;
  const readSantaCutoff = vi
    .fn()
    .mockResolvedValue(open)
    .mockResolvedValueOnce(open)
    .mockResolvedValueOnce(finalCutoff);
  const fixture = createAutoDebitSupabase({
    goals: [goal],
    readSantaCutoff,
    readExistingContribution: () =>
      state ? { id: rowIds.contributionId, status: 'processing' } : null,
  });
  const fallback = fixture.supabase.rpc.getMockImplementation();
  const call = vi.fn(async (name: string, args?: Record<string, unknown>) => {
    if (name === prepareRpc) {
      if (state) return { data: null, error: null };
      state = 'prepared';
      return { data: rowIds, error: null };
    }
    if (name === transitionRpc) {
      if (args?.p_action === 'release') return failure;
      if (state !== 'prepared') return unchanged;
      if (args?.p_action === 'recover' && expired) {
        state = null;
        expired = false;
        return cancelled;
      }
      if (args?.p_action === 'dispatch') {
        state = 'dispatch_authorized';
        return {
          data: { outcome: 'dispatch_authorized', cutoff, dispatchReceipt },
          error: null,
        };
      }
      return unchanged;
    }
    return fallback?.(name);
  });
  const chargeAuthorizationFn = vi
    .fn()
    .mockRejectedValue(new Error('Provider outcome unknown'));
  const run = () =>
    chargeDueCustomerSavingsGoals({
      supabase: {
        ...fixture.supabase,
        rpc: call,
      } as unknown as SavingsAutoDebitDatabaseClient,
      chargeAuthorizationFn,
      loadSavedPaymentMethodFn: vi.fn().mockResolvedValue({
        authorization_code: 'AUTH_test',
        provider_customer_email: 'qa@example.invalid',
      }),
      now,
      readExecutionTime: () => now,
    });

  await expect(run()).resolves.toMatchObject({ errored: 1, processed: 0 });
  expect(call).toHaveBeenCalledWith(
    transitionRpc,
    expect.objectContaining({ p_action: 'release' })
  );
  await expect(run()).resolves.toMatchObject({ skipped: 1, processed: 0 });
  expect(chargeAuthorizationFn).not.toHaveBeenCalled();

  expired = true;
  await Promise.all([run(), run()]);
  expect(chargeAuthorizationFn).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ reference: 'SVG-111111111111-2026-12-25' })
  );
  expect(call).toHaveBeenCalledWith(
    transitionRpc,
    expect.objectContaining({
      p_action: 'dispatch',
      p_transaction_id: rowIds.transactionId,
    })
  );
  expired = true;
  await expect(run()).resolves.toMatchObject({ skipped: 1, processed: 0 });
  expect(chargeAuthorizationFn).toHaveBeenCalledOnce();
});

it.each([
  { response: failure, errored: 1 },
  {
    response: { data: { outcome: 'dispatch_authorized', cutoff }, error: null },
    errored: 1,
  },
  {
    response: {
      data: {
        outcome: 'dispatch_authorized',
        cutoff: 'infinity',
        dispatchReceipt,
      },
      error: null,
    },
    errored: 1,
  },
  {
    response: {
      data: { outcome: 'dispatch_authorized', cutoff, dispatchReceipt },
      error: null,
    },
    errored: 0,
  },
])('never submits with an unknown authorization or a receipt from the previous Lagos day', async ({
  response,
  errored,
}) => {
  const start = new Date('2026-12-24T22:59:59Z');
  const readExecutionTime = vi.fn(() => start);
  const fixture = createAutoDebitSupabase({ goals: [goal] });
  const fallback = fixture.supabase.rpc.getMockImplementation();
  const rpc = vi.fn(async (name: string, args?: { p_action?: string }) => {
    if (name === transitionRpc && args?.p_action === 'dispatch') {
      readExecutionTime.mockReturnValue(new Date('2026-12-24T23:00:00Z'));
      return response;
    }
    return fallback?.(name, args);
  });
  const chargeAuthorizationFn = vi.fn();
  await expect(
    chargeDueCustomerSavingsGoals({
      supabase: {
        ...fixture.supabase,
        rpc,
      } as unknown as SavingsAutoDebitDatabaseClient,
      now: start,
      readExecutionTime,
      chargeAuthorizationFn,
      loadSavedPaymentMethodFn: vi.fn().mockResolvedValue({
        authorization_code: 'AUTH_test',
        provider_customer_email: 'qa@example.invalid',
      }),
    })
  ).resolves.toMatchObject({ errored, processed: 0 });
  expect(rpc).toHaveBeenCalledWith(
    transitionRpc,
    expect.objectContaining({ p_action: 'dispatch' })
  );
  expect(rpc).not.toHaveBeenCalledWith(
    transitionRpc,
    expect.objectContaining({ p_action: 'release' })
  );
  const cancelAuthorized = expect.objectContaining({
    p_action: 'cancel_authorized',
    p_dispatch_receipt: dispatchReceipt,
  });
  if (errored)
    expect(rpc).not.toHaveBeenCalledWith(transitionRpc, cancelAuthorized);
  else expect(rpc).toHaveBeenCalledWith(transitionRpc, cancelAuthorized);
  expect(chargeAuthorizationFn).not.toHaveBeenCalled();
});
