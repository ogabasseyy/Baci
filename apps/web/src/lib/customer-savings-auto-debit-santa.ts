import { z } from 'zod';
import { readOpenSantaSavingsAutoDebitCutoff } from '@/lib/customer-savings-auto-debit-db';
import { getLagosParts } from '@/lib/customer-savings-auto-debit-schedule';
import type {
  DueSavingsGoalRow,
  SavingsAutoDebitDatabaseClient,
} from '@/lib/customer-savings-auto-debit-types';
import { logger } from '@/lib/logger';

const preparedRowsSchema = z.object({
  transactionId: z.uuid(),
  contributionId: z.uuid(),
});
const outcomeSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('unchanged') }),
  z.object({ outcome: z.literal('cancelled') }),
  z.object({
    outcome: z.literal('dispatch_authorized'),
    cutoff: z.iso.datetime({ offset: true }),
    dispatchReceipt: z.uuid(),
  }),
]);

type SantaDebitScope = {
  goal: DueSavingsGoalRow;
  idempotencyKey: string;
  periodKey: string;
  reference: string;
};

async function transitionSantaDebit(
  supabase: SavingsAutoDebitDatabaseClient,
  scope: SantaDebitScope,
  action: 'recover' | 'release' | 'cancel' | 'dispatch' | 'cancel_authorized',
  rows?: z.infer<typeof preparedRowsSchema>,
  dispatchReceipt?: string
) {
  const { data, error } = await supabase.rpc(
    'transition_santa_savings_auto_debit',
    {
      p_merchant_id: scope.goal.merchant_id,
      p_goal_id: scope.goal.id,
      p_idempotency_key: scope.idempotencyKey,
      p_gateway_reference: scope.reference,
      p_action: action,
      p_transaction_id: rows?.transactionId ?? null,
      p_contribution_id: rows?.contributionId ?? null,
      p_saved_payment_method_id:
        action === 'dispatch' ? scope.goal.saved_payment_method_id : null,
      p_dispatch_receipt: dispatchReceipt ?? null,
    }
  );
  const parsed = outcomeSchema.safeParse(data);
  if (
    error ||
    !parsed.success ||
    (parsed.data.outcome !== 'unchanged' &&
      (action === 'dispatch') !==
        (parsed.data.outcome === 'dispatch_authorized'))
  )
    throw new Error('Could not update the Santa Savings debit preparation');
  return parsed.data;
}

export async function recoverExpiredSantaDebit(
  supabase: SavingsAutoDebitDatabaseClient,
  scope: SantaDebitScope
) {
  const result = await transitionSantaDebit(supabase, scope, 'recover');
  return result.outcome === 'cancelled';
}

export async function prepareSantaDebitForDispatch({
  amount,
  nowIso,
  scope,
  supabase,
  readExecutionTime,
}: {
  amount: number;
  nowIso: string;
  scope: SantaDebitScope;
  supabase: SavingsAutoDebitDatabaseClient;
  readExecutionTime: () => Date;
}) {
  const { data, error } = await supabase.rpc(
    'prepare_santa_savings_auto_debit',
    {
      p_merchant_id: scope.goal.merchant_id,
      p_goal_id: scope.goal.id,
      p_customer_id: scope.goal.customer_id,
      p_amount: amount,
      p_idempotency_key: scope.idempotencyKey,
      p_gateway_reference: scope.reference,
      p_scheduled_at: nowIso,
    }
  );
  if (error) throw new Error('Could not prepare the Santa Savings debit');
  if (data === null) return null;
  const { success, data: rows } = preparedRowsSchema.safeParse(data);
  if (!success) throw new Error('Invalid Santa Savings debit preparation');

  let cutoff: number | null;
  try {
    cutoff = await readOpenSantaSavingsAutoDebitCutoff(
      supabase,
      scope.goal,
      readExecutionTime()
    );
  } catch (error) {
    await transitionSantaDebit(supabase, scope, 'release', rows);
    throw error;
  }
  if (cutoff === null || !(readExecutionTime().getTime() < cutoff)) {
    await transitionSantaDebit(supabase, scope, 'cancel', rows);
    return null;
  }

  // An ambiguous dispatch-authority response cannot be retried here. A
  // committed authorization permanently fences this attempt from recovery.
  const result = await transitionSantaDebit(supabase, scope, 'dispatch', rows);
  if (result.outcome !== 'dispatch_authorized') return null;
  const executionTime = readExecutionTime();
  if (
    !(executionTime.getTime() < Date.parse(result.cutoff)) ||
    getLagosParts(executionTime).date !== scope.periodKey
  ) {
    // This invocation holds the receipt and has not called the provider.
    const cancelled = await transitionSantaDebit(
      supabase,
      scope,
      'cancel_authorized',
      rows,
      result.dispatchReceipt
    ).catch(() => null);
    if (cancelled?.outcome !== 'cancelled') {
      logger.warn({
        message: 'Could not cancel the late Santa Savings debit authorization',
        goalId: scope.goal.id,
        merchantId: scope.goal.merchant_id,
      });
    }
    return null;
  }
  return rows;
}
