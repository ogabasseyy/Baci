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
const authorizeRpc = 'authorize_santa_savings_auto_debit';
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
  {
    finalCutoff: failure,
    providerResult: new Error('Charge transport failed'),
  },
  {
    finalCutoff: { data: 'infinity', error: null },
    providerResult: { success: true, data: { status: 'pending' } },
  },
  {
    finalCutoff: failure,
    providerResult: { success: false, error: 'Charge outcome unknown' },
  },
  { finalCutoff: failure, providerResult: { success: true, data: null } },
])('recovers failed cleanup once but keeps an uncertain provider attempt processing', async ({
  finalCutoff,
  providerResult,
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
      return unchanged;
    }
    if (name === authorizeRpc) {
      if (state !== 'prepared') return unchanged;
      state = 'dispatch_authorized';
      return {
        data: {
          outcome: 'dispatch_authorized',
          cutoff,
          dispatchReceipt: args?.p_dispatch_receipt,
        },
        error: null,
      };
    }
    return fallback?.(name);
  });
  const chargeAuthorizationFn = vi.fn().mockImplementation(async () => {
    if (providerResult instanceof Error) throw providerResult;
    return providerResult;
  });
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
  const retries = await Promise.all([run(), run()]);
  expect(retries.flatMap(({ results }) => results)).toContainEqual(
    expect.objectContaining({
      status: 'skipped',
      reason: 'awaiting_provider_verification',
    })
  );
  expect(chargeAuthorizationFn).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ reference: 'SVG-111111111111-2026-12-25' })
  );
  expect(fixture.transactionUpdate).not.toHaveBeenCalled();
  expect(fixture.contributionUpdate).not.toHaveBeenCalled();
  expect(call).toHaveBeenCalledWith(
    authorizeRpc,
    expect.objectContaining({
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
  {
    response: {
      data: { outcome: 'dispatch_authorized', cutoff, dispatchReceipt },
      error: null,
    },
    errored: 0,
    expireBetweenAwaits: true,
  },
  {
    response: {
      data: {
        outcome: 'dispatch_authorized',
        cutoff: '2026-12-24T09:00:00Z',
        dispatchReceipt,
      },
      error: null,
    },
    errored: 0,
    expireBetweenAwaits: true,
    startAt: '2026-12-24T08:59:59Z',
    expiresAt: '2026-12-24T09:00:00Z',
  },
])('leaves the debit unsent when its dispatch authorization is unknown or late', async ({
  response,
  errored,
  expireBetweenAwaits,
  startAt = '2026-12-24T22:59:59Z',
  expiresAt = '2026-12-24T23:00:00Z',
}) => {
  const start = new Date(startAt);
  const readExecutionTime = vi.fn(() => start);
  const fixture = createAutoDebitSupabase({ goals: [goal] });
  const fallback = fixture.supabase.rpc.getMockImplementation();
  const rpc = vi.fn(
    async (
      name: string,
      args?: { p_action?: string; p_dispatch_receipt?: string | null }
    ) => {
      if (name === authorizeRpc) {
        const expire = () =>
          readExecutionTime.mockReturnValue(new Date(expiresAt));
        if (expireBetweenAwaits) {
          // Advance the clock after the preparation helper returns and before the processor resumes.
          void Promise.resolve()
            .then(() => undefined)
            .then(() => undefined)
            .then(expire);
        } else {
          expire();
        }
        return response.data && 'dispatchReceipt' in response.data
          ? {
              ...response,
              data: {
                ...response.data,
                dispatchReceipt: args?.p_dispatch_receipt,
              },
            }
          : response;
      }
      return fallback?.(name, args);
    }
  );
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
    authorizeRpc,
    expect.objectContaining({ p_dispatch_receipt: expect.any(String) })
  );
  const receipt = rpc.mock.calls.find(([name]) => name === authorizeRpc)?.[1]
    ?.p_dispatch_receipt;
  const release = expect.objectContaining({ p_action: 'release' });
  const cancelAuthorized = expect.objectContaining({
    p_action: 'cancel_authorized',
    p_dispatch_receipt: receipt,
  });
  if (errored) {
    expect(rpc).toHaveBeenCalledWith(transitionRpc, release);
    expect(rpc).not.toHaveBeenCalledWith(transitionRpc, cancelAuthorized);
  } else {
    expect(rpc).not.toHaveBeenCalledWith(transitionRpc, release);
    expect(rpc).toHaveBeenCalledWith(transitionRpc, cancelAuthorized);
  }
  expect(chargeAuthorizationFn).not.toHaveBeenCalled();
});

it('settles an authorized Santa debit whose provider response arrives after cutoff', async () => {
  const start = new Date('2026-12-25T22:59:59Z');
  const readExecutionTime = vi.fn(() => start);
  const { supabase } = createAutoDebitSupabase({ goals: [goal] });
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
    expect.objectContaining({ p_goal_id: goal.id })
  );
  expect(supabase.rpc).not.toHaveBeenCalledWith(
    transitionRpc,
    expect.objectContaining({ p_action: 'cancel_authorized' })
  );
});
