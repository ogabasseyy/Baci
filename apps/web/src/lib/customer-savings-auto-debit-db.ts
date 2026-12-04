import { z } from 'zod';
import {
  getLagosParts,
  hasSantaSavingsDebitExpired,
} from '@/lib/customer-savings-auto-debit-schedule';
import type {
  DueSavingsGoalRow,
  ExistingContributionRow,
  SavingsAutoDebitDatabaseClient,
  TransactionRow,
} from '@/lib/customer-savings-auto-debit-types';
import type { Json } from '@/types/supabase';

const santaCutoffSchema = z.iso.datetime({ offset: true });

export async function readOpenSantaSavingsAutoDebitCutoff(
  supabase: SavingsAutoDebitDatabaseClient,
  goal: DueSavingsGoalRow,
  executionTime: Date
) {
  if (hasSantaSavingsDebitExpired(goal, getLagosParts(executionTime).date))
    return null;

  const { data, error } = await supabase.rpc(
    'get_santa_savings_auto_debit_cutoff',
    { p_goal_id: goal.id, p_merchant_id: goal.merchant_id }
  );
  if (error) throw new Error('Could not verify the Santa Savings debit cutoff');
  if (data === null) return null;
  if (!santaCutoffSchema.safeParse(data).success) {
    throw new Error('Invalid Santa Savings debit cutoff');
  }
  const cutoff = Date.parse(data);
  if (!Number.isFinite(cutoff))
    throw new Error('Invalid Santa Savings debit cutoff');
  return cutoff;
}

export async function getExistingSavingsContribution(
  supabase: SavingsAutoDebitDatabaseClient,
  merchantId: string,
  idempotencyKey: string
) {
  const { data, error } = await supabase
    .from('customer_savings_contributions')
    .select('id, status')
    .eq('merchant_id', merchantId)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();

  if (error) {
    throw new Error(error.message ?? 'Failed to check savings contribution');
  }

  return data as ExistingContributionRow | null;
}

export async function createSavingsAutoDebitTransaction({
  amount,
  goal,
  idempotencyKey,
  nowIso,
  periodKey,
  reference,
  supabase,
}: {
  amount: number;
  goal: DueSavingsGoalRow;
  idempotencyKey: string;
  nowIso: string;
  periodKey: string;
  reference: string;
  supabase: SavingsAutoDebitDatabaseClient;
}) {
  const { data, error } = await supabase
    .from('transactions')
    .insert({
      amount,
      currency: 'NGN',
      description: 'Customer savings auto-debit contribution',
      gateway: 'paystack',
      gateway_reference: reference,
      merchant_amount: 0,
      merchant_id: goal.merchant_id,
      metadata: {
        customer_id: goal.customer_id,
        goal_id: goal.id,
        idempotency_key: idempotencyKey,
        period_key: periodKey,
        transaction_type: 'savings_auto_debit',
      },
      order_id: null,
      platform_fee: 0,
      status: 'pending',
      transaction_type: 'payment',
      updated_at: nowIso,
    })
    .select('id')
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? 'Failed to create savings transaction');
  }

  if (
    typeof data !== 'object' ||
    data === null ||
    !('id' in data) ||
    (typeof (data as TransactionRow).id !== 'string' &&
      typeof (data as TransactionRow).id !== 'number')
  ) {
    throw new Error('Savings transaction insert did not return a valid id');
  }

  return String((data as TransactionRow).id);
}

export async function markSavingsAutoDebitContributionFailed(
  supabase: SavingsAutoDebitDatabaseClient,
  contributionId: string,
  reason: string,
  nowIso: string
) {
  const { error } = await supabase
    .from('customer_savings_contributions')
    .update({
      failed_at: nowIso,
      failure_reason: reason,
      status: 'failed',
      updated_at: nowIso,
    })
    .eq('id', contributionId);

  if (error) {
    throw new Error(
      `Failed to mark savings contribution ${contributionId} as failed: ${
        error.message ?? reason
      }`
    );
  }
}

export async function recordSavingsAllocationReconciliation({
  amount,
  error,
  goal,
  idempotencyKey,
  reference,
  supabase,
  transactionId,
  walletCreditApplied,
}: {
  amount: number;
  error: unknown;
  goal: DueSavingsGoalRow;
  idempotencyKey: string;
  reference: string;
  supabase: SavingsAutoDebitDatabaseClient;
  transactionId: string;
  walletCreditApplied: boolean;
}) {
  const errorMessage =
    error instanceof Error ? error.message : 'Savings allocation failed';
  const { error: reconciliationError } = await supabase
    .from('reconciliation_review')
    .insert({
      issue_type: 'customer_savings_auto_debit_allocation_failed',
      metadata: {
        amount,
        customer_id: goal.customer_id,
        goal_id: goal.id,
        idempotency_key: idempotencyKey,
        merchant_id: goal.merchant_id,
        wallet_credit_applied: walletCreditApplied,
      },
      paystack_ref: reference,
      reason: errorMessage,
      txn_id: transactionId,
    });

  if (reconciliationError) {
    throw new Error(
      `Savings auto-debit post-charge failure needed reconciliation, and reconciliation filing failed: ${
        reconciliationError.message ?? errorMessage
      }`
    );
  }
}

export async function createSavingsAutoDebitContribution({
  amount,
  goal,
  idempotencyKey,
  nowIso,
  supabase,
  transactionId,
}: {
  amount: number;
  goal: DueSavingsGoalRow;
  idempotencyKey: string;
  nowIso: string;
  supabase: SavingsAutoDebitDatabaseClient;
  transactionId: string;
}) {
  const { data: contribution, error: contributionError } = await supabase
    .from('customer_savings_contributions')
    .insert({
      amount,
      customer_id: goal.customer_id,
      goal_id: goal.id,
      idempotency_key: idempotencyKey,
      merchant_id: goal.merchant_id,
      metadata: {
        request_fingerprint: {
          amount,
          customerId: goal.customer_id,
          goalId: goal.id,
          merchantId: goal.merchant_id,
          sourceId: transactionId,
          sourceType: 'paystack_authorization',
        },
      },
      scheduled_for: nowIso,
      source_type: 'paystack_authorization',
      status: 'processing',
      transaction_id: transactionId,
    })
    .select('id')
    .single();

  if (contributionError || !contribution) {
    throw new Error(
      contributionError?.message ?? 'Failed to create savings contribution'
    );
  }
  return contribution.id;
}

export async function cancelUnsentSavingsAutoDebit(
  supabase: SavingsAutoDebitDatabaseClient,
  prepared: {
    goal: DueSavingsGoalRow;
    transactionId: string;
    contributionId: string;
    idempotencyKey: string;
    reference: string;
    retryable: boolean;
  }
) {
  const { data, error } = await supabase.rpc(
    'cancel_unsent_santa_savings_auto_debit',
    {
      p_merchant_id: prepared.goal.merchant_id,
      p_goal_id: prepared.goal.id,
      p_transaction_id: prepared.transactionId,
      p_contribution_id: prepared.contributionId,
      p_idempotency_key: prepared.idempotencyKey,
      p_gateway_reference: prepared.reference,
      p_retryable: prepared.retryable,
    }
  );
  if (error || data !== true) {
    throw new Error('Could not safely cancel the unsent Santa Savings debit');
  }
}

export async function updateSavingsAutoDebitTransaction(
  supabase: SavingsAutoDebitDatabaseClient,
  transactionId: string,
  outcome: {
    gateway_response: Json;
    status: 'completed' | 'failed';
    updated_at: string;
  }
) {
  const { error } = await supabase
    .from('transactions')
    .update(outcome)
    .eq('id', transactionId);
  if (error) {
    throw new Error(
      `Failed to update savings auto-debit transaction ${transactionId}: ${
        error.message ?? 'Transaction update failed'
      }`
    );
  }
}
