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
  periodKey: '2026-12-25',
  reference: 'SVG-111111111111-2026-12-25',
};
const dispatchAuthorized = {
  outcome: 'dispatch_authorized',
  cutoff,
  dispatchReceipt,
};

function prepareWithDispatchResult(data: unknown, error: unknown = null) {
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ data: rows, error: null })
    .mockResolvedValueOnce({ data: cutoff, error: null })
    .mockResolvedValueOnce({ data, error });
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

it('returns the prepared pair only after dispatch authorization scoped to that pair', async () => {
  const { prepared, rpc } = prepareWithDispatchResult(dispatchAuthorized);

  await expect(prepared).resolves.toEqual(rows);
  expect(rpc).toHaveBeenLastCalledWith('transition_santa_savings_auto_debit', {
    p_merchant_id: scope.goal.merchant_id,
    p_goal_id: scope.goal.id,
    p_idempotency_key: scope.idempotencyKey,
    p_gateway_reference: scope.reference,
    p_action: 'dispatch',
    p_transaction_id: rows.transactionId,
    p_contribution_id: rows.contributionId,
    p_saved_payment_method_id: scope.goal.saved_payment_method_id,
    p_dispatch_receipt: null,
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
  expect(rpc).toHaveBeenCalledTimes(3);
  expect(rpc).toHaveBeenLastCalledWith(
    'transition_santa_savings_auto_debit',
    expect.objectContaining({ p_action: 'dispatch' })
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
