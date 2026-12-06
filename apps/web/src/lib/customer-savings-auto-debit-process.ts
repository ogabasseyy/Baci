import {
  createSavingsAutoDebitClaim,
  getExistingSavingsContribution,
  markSavingsAutoDebitContributionFailed,
  readOpenSantaSavingsAutoDebitCutoff,
  recordSavingsAllocationReconciliation,
  updateSavingsAutoDebitTransaction,
} from '@/lib/customer-savings-auto-debit-db';
import {
  cancelUnsentSantaAuthorization,
  prepareSantaDebitForDispatch,
  recoverExpiredSantaDebit,
} from '@/lib/customer-savings-auto-debit-santa';
import { isDefinitiveSantaChargeOutcome } from '@/lib/customer-savings-auto-debit-santa-provider-outcome';
import {
  asSavingsNumber,
  getLagosParts,
  getSavingsAutoDebitPeriodKey,
  getSavingsAutoDebitReference,
  isSantaSavingsGoal,
} from '@/lib/customer-savings-auto-debit-schedule';
import type {
  DueSavingsGoalRow,
  SavedChargeMethod,
  SavingsAutoDebitDatabaseClient,
} from '@/lib/customer-savings-auto-debit-types';
import type {
  ChargeAuthorizationResponse,
  PaystackResult,
} from '@/lib/paystack';

export interface GoalChargeResult {
  goalId: string;
  idempotencyKey: string;
  reference: string;
  status: 'charged' | 'failed' | 'skipped';
  reason?: string;
}

export interface SavingsAutoDebitProcessDependencies {
  chargeAuthorizationFn: typeof import('@/lib/paystack').chargeAuthorization;
  creditWalletTopUpFn: typeof import('@/lib/customer-wallet-top-up').creditWalletTopUp;
  loadSavedPaymentMethodFn: typeof import('@/lib/customer-saved-payment-methods').getSavedPaymentMethodById;
  now: Date;
  readExecutionTime: () => Date;
  supabase: SavingsAutoDebitDatabaseClient;
}

function getFailureMessage(
  charge: PaystackResult<ChargeAuthorizationResponse>
) {
  return charge.success
    ? charge.data.gateway_response ||
        charge.data.message ||
        'Saved card charge failed'
    : charge.error;
}

function getUnexpectedChargeFailureMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Saved card charge could not be completed';
}

export async function processSavingsGoal(
  input: SavingsAutoDebitProcessDependencies,
  goal: DueSavingsGoalRow
): Promise<GoalChargeResult> {
  const notDue = {
    goalId: goal.id,
    idempotencyKey: '',
    reference: '',
    reason: 'not_due',
    status: 'skipped',
  } as const;
  // The run timestamp determines the period key. The current campaign gates the charge.
  const periodKey = getSavingsAutoDebitPeriodKey(goal, input.now);
  if (!periodKey) return notDue;

  const remaining =
    asSavingsNumber(goal.target_amount) - asSavingsNumber(goal.current_amount);
  const amount = Math.min(asSavingsNumber(goal.contribution_amount), remaining);
  if (amount <= 0 || !goal.saved_payment_method_id) {
    return {
      goalId: goal.id,
      idempotencyKey: '',
      reference: '',
      reason: 'not_chargeable',
      status: 'skipped',
    };
  }
  const idempotencyKey = `savings:${goal.id}:${periodKey}`;
  const reference = getSavingsAutoDebitReference(goal.id, periodKey);
  const result = { goalId: goal.id, idempotencyKey, reference };
  const pending = {
    ...notDue,
    ...result,
    reason: 'awaiting_provider_verification',
  };
  const santaScope = isSantaSavingsGoal(goal)
    ? { goal, idempotencyKey, reference }
    : null;
  const existing = await getExistingSavingsContribution(
    input.supabase,
    goal.merchant_id,
    idempotencyKey
  );
  if (
    existing &&
    !(
      santaScope &&
      existing.status === 'processing' &&
      (await recoverExpiredSantaDebit(input.supabase, santaScope))
    )
  ) {
    return {
      ...result,
      reason: `existing_${existing.status}`,
      status: 'skipped',
    };
  }

  const savedMethod = (await input.loadSavedPaymentMethodFn({
    customerId: goal.customer_id,
    merchantId: goal.merchant_id,
    savedPaymentMethodId: goal.saved_payment_method_id,
    supabase: input.supabase,
  })) as SavedChargeMethod | null;
  if (
    !savedMethod?.authorization_code ||
    !savedMethod.provider_customer_email
  ) {
    return {
      ...result,
      reason: 'saved_payment_method_unavailable',
      status: 'failed',
    };
  }

  if (santaScope) {
    // A closed campaign is an ordinary skip. A failed cutoff read prevents
    // this charge and alerts the scheduler after the other goals finish.
    const cutoff = await readOpenSantaSavingsAutoDebitCutoff(
      input.supabase,
      goal,
      input.readExecutionTime()
    );
    if (cutoff === null || !(input.readExecutionTime().getTime() < cutoff))
      return notDue;
  }

  const nowIso = input.now.toISOString();
  const santaAuthorization = santaScope
    ? await prepareSantaDebitForDispatch({
        amount,
        nowIso,
        scope: santaScope,
        supabase: input.supabase,
        readExecutionTime: input.readExecutionTime,
      })
    : null;
  const prepared = santaScope
    ? santaAuthorization
    : await createSavingsAutoDebitClaim({
        amount,
        goal,
        idempotencyKey,
        nowIso,
        periodKey,
        reference,
        supabase: input.supabase,
      });
  if (!prepared) return { ...notDue, ...result };
  const { transactionId, contributionId } = prepared;
  if (santaScope && santaAuthorization) {
    const executionTime = input.readExecutionTime();
    if (
      !(executionTime.getTime() < santaAuthorization.cutoffAt) ||
      getLagosParts(executionTime).date !== periodKey
    ) {
      await cancelUnsentSantaAuthorization(
        input.supabase,
        santaScope,
        santaAuthorization
      );
      return { ...notDue, ...result };
    }
  }
  let charge: PaystackResult<ChargeAuthorizationResponse>;
  try {
    charge = await input.chargeAuthorizationFn({
      amount: Math.round(amount * 100),
      authorization_code: savedMethod.authorization_code,
      email: savedMethod.provider_customer_email,
      metadata: {
        customer_id: goal.customer_id,
        goal_id: goal.id,
        idempotency_key: idempotencyKey,
        transaction_type: 'savings_auto_debit',
      },
      reference,
    });
  } catch (error) {
    if (santaScope) return pending;
    const failureMessage = getUnexpectedChargeFailureMessage(error);
    await updateSavingsAutoDebitTransaction(input.supabase, transactionId, {
      gateway_response: { error: failureMessage },
      status: 'failed',
      updated_at: nowIso,
    });

    await markSavingsAutoDebitContributionFailed(
      input.supabase,
      contributionId,
      failureMessage,
      nowIso
    );
    return { ...result, status: 'failed' };
  }
  // Keep uncertain Santa outcomes fenced for reconciliation.
  if (santaScope && !isDefinitiveSantaChargeOutcome(charge)) return pending;
  // Apply confirmed results even when Paystack responds after cutoff.
  const charged = charge.success && charge.data.status === 'success';
  await updateSavingsAutoDebitTransaction(input.supabase, transactionId, {
    gateway_response: charge.success ? charge.data : charge,
    status: charged ? 'completed' : 'failed',
    updated_at: nowIso,
  });

  if (!charged) {
    await markSavingsAutoDebitContributionFailed(
      input.supabase,
      contributionId,
      getFailureMessage(charge),
      nowIso
    );
    return { ...result, status: 'failed' };
  }

  let walletCreditApplied = false;
  try {
    await input.creditWalletTopUpFn({
      amount,
      customerId: goal.customer_id,
      gateway: 'paystack',
      merchantId: goal.merchant_id,
      reference,
      supabase: input.supabase,
      transactionId,
    });
    walletCreditApplied = true;

    const { error: allocationError } = await input.supabase.rpc(
      'allocate_customer_savings_contribution',
      {
        p_amount: amount,
        p_customer_id: goal.customer_id,
        p_description: 'Scheduled device savings auto-debit',
        p_goal_id: goal.id,
        p_idempotency_key: idempotencyKey,
        p_merchant_id: goal.merchant_id,
        p_source_id: transactionId,
        p_source_type: 'paystack_authorization',
      }
    );
    if (allocationError) {
      throw new Error(allocationError.message ?? 'Savings allocation failed');
    }
  } catch (error) {
    const cleanupResults = await Promise.allSettled([
      recordSavingsAllocationReconciliation({
        amount,
        error,
        goal,
        idempotencyKey,
        reference,
        supabase: input.supabase,
        transactionId,
        walletCreditApplied,
      }),
      markSavingsAutoDebitContributionFailed(
        input.supabase,
        contributionId,
        getUnexpectedChargeFailureMessage(error),
        nowIso
      ),
    ]);
    const cleanupFailure = cleanupResults.find(
      (result) => result.status === 'rejected'
    );
    if (cleanupFailure?.status === 'rejected') {
      throw cleanupFailure.reason;
    }
    throw error;
  }

  return { ...result, status: 'charged' };
}
