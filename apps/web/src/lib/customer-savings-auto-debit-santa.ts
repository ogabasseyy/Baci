import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { readOpenSantaSavingsAutoDebitCutoff } from '@/lib/customer-savings-auto-debit-db';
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
  reference: string;
};

type PreparedSantaDebit = z.infer<typeof preparedRowsSchema>;
type SantaDebitReceipt = PreparedSantaDebit & {
  dispatchReceipt: string;
};
type AuthorizedSantaDebit = SantaDebitReceipt & { cutoffAt: number };

function debitScopeArgs(scope: SantaDebitScope) {
  return {
    p_merchant_id: scope.goal.merchant_id,
    p_goal_id: scope.goal.id,
    p_idempotency_key: scope.idempotencyKey,
    p_gateway_reference: scope.reference,
  };
}

async function transitionSantaDebit(
  supabase: SavingsAutoDebitDatabaseClient,
  scope: SantaDebitScope,
  action: 'recover' | 'release' | 'cancel' | 'cancel_authorized',
  rows?: PreparedSantaDebit,
  dispatchReceipt?: string
) {
  const { data, error } = await supabase.rpc(
    'transition_santa_savings_auto_debit',
    {
      ...debitScopeArgs(scope),
      p_action: action,
      p_transaction_id: rows?.transactionId ?? null,
      p_contribution_id: rows?.contributionId ?? null,
      p_saved_payment_method_id: null,
      p_dispatch_receipt: dispatchReceipt ?? null,
    }
  );
  const parsed = outcomeSchema.safeParse(data);
  if (error || !parsed.success || parsed.data.outcome === 'dispatch_authorized')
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

export async function cancelUnsentSantaAuthorization(
  supabase: SavingsAutoDebitDatabaseClient,
  scope: SantaDebitScope,
  authorization: SantaDebitReceipt
) {
  // This invocation holds the receipt and is still before its provider call.
  const cancelled = await transitionSantaDebit(
    supabase,
    scope,
    'cancel_authorized',
    authorization,
    authorization.dispatchReceipt
  ).catch(() => null);
  if (cancelled?.outcome !== 'cancelled') {
    logger.warn({
      message: 'Could not cancel the unsent Santa Savings debit authorization',
      goalId: scope.goal.id,
      merchantId: scope.goal.merchant_id,
    });
  }
}

async function authorizeSantaDebit(
  supabase: SavingsAutoDebitDatabaseClient,
  scope: SantaDebitScope,
  rows: PreparedSantaDebit
): Promise<AuthorizedSantaDebit | null> {
  const receipt = { ...rows, dispatchReceipt: randomUUID() };
  try {
    const { data, error } = await supabase.rpc(
      'authorize_santa_savings_auto_debit',
      {
        ...debitScopeArgs(scope),
        p_transaction_id: rows.transactionId,
        p_contribution_id: rows.contributionId,
        p_saved_payment_method_id: scope.goal.saved_payment_method_id,
        p_dispatch_receipt: receipt.dispatchReceipt,
      }
    );
    const parsed = outcomeSchema.safeParse(data);
    if (!error && parsed.success) {
      if (parsed.data.outcome === 'unchanged') return null;
      if (
        parsed.data.outcome === 'dispatch_authorized' &&
        parsed.data.dispatchReceipt === receipt.dispatchReceipt
      ) {
        return { ...receipt, cutoffAt: Date.parse(parsed.data.cutoff) };
      }
    }
  } catch {
    // A transport rejection and an invalid acknowledgment share the same recovery path.
  }

  // Release the exact preparation if authorization is still pending. If the
  // database committed first, the worker's receipt can retire that unsent authorization.
  const released = await transitionSantaDebit(
    supabase,
    scope,
    'release',
    rows
  ).catch(() => null);
  if (released?.outcome !== 'cancelled') {
    await cancelUnsentSantaAuthorization(supabase, scope, receipt);
  }
  throw new Error('Could not update the Santa Savings debit preparation');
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
}): Promise<AuthorizedSantaDebit | null> {
  const { data, error } = await supabase.rpc(
    'prepare_santa_savings_auto_debit',
    {
      ...debitScopeArgs(scope),
      p_customer_id: scope.goal.customer_id,
      p_amount: amount,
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
  // Recheck the clock because the cutoff RPC can return after the campaign closes.
  if (cutoff === null || !(readExecutionTime().getTime() < cutoff)) {
    await transitionSantaDebit(supabase, scope, 'cancel', rows);
    return null;
  }

  return authorizeSantaDebit(supabase, scope, rows);
}
