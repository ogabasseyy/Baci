import { expect, it, vi } from 'vitest';
import { baseDueGoal } from './customer-savings-auto-debit.test-utils';
import {
  prepareSantaDebitForDispatch,
  recoverExpiredSantaDebit,
} from './customer-savings-auto-debit-santa';
import type { SavingsAutoDebitDatabaseClient } from './customer-savings-auto-debit-types';

const executionTime = new Date('2026-12-25T12:00:00Z');
const cutoff = '2026-12-25T23:00:00Z';
const dispatchReceipt = '80000000-0000-4000-8000-000000000003';
const rows = {
  transactionId: '80000000-0000-4000-8000-000000000001',
  contributionId: '80000000-0000-4000-8000-000000000002',
};
const scope = {
  goal: {
    ...baseDueGoal,
    maturity_date: '2026-12-25',
    metadata: { santaSavingsTargetPercent: 80 },
  },
  idempotencyKey: 'savings:11111111-1111-4111-8111-111111111111:2026-12-25',
  reference: 'SVG-111111111111-2026-12-25',
};
const dispatchAuthorized = {
  outcome: 'dispatch_authorized',
  cutoff,
  dispatchReceipt,
};

it.each([
  {
    label: 'authorization committed before the response was lost',
    committed: true,
    response: { data: null, error: { message: 'response lost' } },
  },
  {
    label: 'malformed acknowledgment for a committed authorization',
    committed: true,
    response: {
      data: { outcome: 'dispatch_authorized', cutoff, dispatchReceipt },
      error: null,
    },
  },
  {
    label: 'release won before authorization committed',
    committed: false,
    response: { data: null, error: { message: 'request failed' } },
  },
])('retires the exact unsent pair when $label', async ({
  committed,
  response,
}) => {
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ data: rows, error: null })
    .mockResolvedValueOnce({ data: cutoff, error: null })
    .mockResolvedValueOnce(response)
    .mockResolvedValueOnce({
      data: { outcome: committed ? 'unchanged' : 'cancelled' },
      error: null,
    })
    .mockResolvedValueOnce({ data: { outcome: 'cancelled' }, error: null });
  await expect(
    prepareSantaDebitForDispatch({
      amount: 20_000,
      nowIso: executionTime.toISOString(),
      scope,
      supabase: { rpc } as unknown as SavingsAutoDebitDatabaseClient,
      readExecutionTime: () => executionTime,
    })
  ).rejects.toThrow();

  const [, request] = rpc.mock.calls[2];
  expect(request.p_dispatch_receipt).toMatch(/^[0-9a-f-]{36}$/);
  expect(rpc).toHaveBeenNthCalledWith(
    4,
    'transition_santa_savings_auto_debit',
    expect.objectContaining({
      p_action: 'release',
      p_transaction_id: rows.transactionId,
      p_contribution_id: rows.contributionId,
    })
  );
  if (committed) {
    expect(rpc).toHaveBeenNthCalledWith(
      5,
      'transition_santa_savings_auto_debit',
      expect.objectContaining({
        p_action: 'cancel_authorized',
        p_transaction_id: rows.transactionId,
        p_contribution_id: rows.contributionId,
        p_dispatch_receipt: request.p_dispatch_receipt,
      })
    );
  } else {
    expect(rpc).toHaveBeenCalledTimes(4);
  }
});

function prepareWithDispatchResult(
  data: unknown,
  error: unknown = null,
  echoReceipt = false
) {
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ data: rows, error: null })
    .mockResolvedValueOnce({ data: cutoff, error: null })
    .mockImplementationOnce(async (_name, args) => ({
      data: echoReceipt
        ? { ...dispatchAuthorized, dispatchReceipt: args.p_dispatch_receipt }
        : data,
      error,
    }))
    .mockResolvedValueOnce({ data: { outcome: 'cancelled' }, error: null });
  const supabase = { rpc } as unknown as SavingsAutoDebitDatabaseClient;
  return {
    rpc,
    prepared: prepareSantaDebitForDispatch({
      amount: 20000,
      nowIso: executionTime.toISOString(),
      scope,
      supabase,
      readExecutionTime: () => executionTime,
    }),
  };
}

it('returns the cutoff and receipt with the exact authorized pair', async () => {
  const { prepared, rpc } = prepareWithDispatchResult(
    dispatchAuthorized,
    null,
    true
  );

  const authorization = await prepared;
  expect(authorization).toEqual({
    ...rows,
    cutoffAt: Date.parse(cutoff),
    dispatchReceipt: rpc.mock.calls[2][1].p_dispatch_receipt,
  });
  expect(rpc).toHaveBeenLastCalledWith('authorize_santa_savings_auto_debit', {
    p_merchant_id: scope.goal.merchant_id,
    p_goal_id: scope.goal.id,
    p_idempotency_key: scope.idempotencyKey,
    p_gateway_reference: scope.reference,
    p_transaction_id: rows.transactionId,
    p_contribution_id: rows.contributionId,
    p_saved_payment_method_id: scope.goal.saved_payment_method_id,
    p_dispatch_receipt: expect.stringMatching(/^[0-9a-f-]{36}$/),
  });
});

it.each([
  {
    label: 'dispatch returns a cancellation outcome',
    data: { outcome: 'cancelled' },
    error: null,
  },
  {
    label: 'dispatch returns an invalid receipt',
    data: { ...dispatchAuthorized, dispatchReceipt: 'not-a-receipt' },
    error: null,
  },
  {
    label: 'dispatch returns an invalid cutoff',
    data: { ...dispatchAuthorized, cutoff: 'infinity' },
    error: null,
  },
  {
    label: 'dispatch reports a transport error alongside an authorization',
    data: dispatchAuthorized,
    error: { message: 'response could not be verified' },
  },
])('leaves the preparation fenced when $label', async ({ data, error }) => {
  const { prepared, rpc } = prepareWithDispatchResult(data, error);

  await expect(prepared).rejects.toThrow(
    'Could not update the Santa Savings debit preparation'
  );
  expect(rpc).toHaveBeenCalledTimes(4);
  expect(rpc).toHaveBeenLastCalledWith(
    'transition_santa_savings_auto_debit',
    expect.objectContaining({ p_action: 'release' })
  );
});

it('rejects an authorization-shaped response to recovery', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: dispatchAuthorized, error: null });
  const supabase = { rpc } as unknown as SavingsAutoDebitDatabaseClient;

  await expect(recoverExpiredSantaDebit(supabase, scope)).rejects.toThrow(
    'Could not update the Santa Savings debit preparation'
  );
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    'transition_santa_savings_auto_debit',
    expect.objectContaining({
      p_action: 'recover',
      p_transaction_id: null,
      p_contribution_id: null,
      p_dispatch_receipt: null,
    })
  );
});
