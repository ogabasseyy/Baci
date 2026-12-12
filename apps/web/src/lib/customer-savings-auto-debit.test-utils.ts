import { vi } from 'vitest';
import type {
  DueSavingsGoalRow,
  ExistingContributionRow,
} from './customer-savings-auto-debit-types';

export function createChain(result: unknown) {
  const chain = {
    eq: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(result),
    lt: vi.fn().mockReturnThis(),
    lte: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue(result),
    neq: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockResolvedValue(result),
    select: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue(result),
    update: vi.fn().mockReturnThis(),
  };
  return chain;
}

export const baseDueGoal: DueSavingsGoalRow = {
  contribution_amount: '20000',
  contribution_frequency: 'daily',
  current_amount: '100000',
  customer_id: 'customer-1',
  id: '11111111-1111-4111-8111-111111111111',
  maturity_date: '2026-06-30',
  merchant_id: 'merchant-1',
  preferred_debit_time: '06:20:00',
  saved_payment_method_id: 'payment-method-1',
  start_date: '2026-05-20',
  target_amount: '800000',
};

export const santaDebitTestGoal: DueSavingsGoalRow = {
  ...baseDueGoal,
  start_date: '2026-12-07',
  maturity_date: '2026-12-25',
  metadata: { santaSavingsTargetPercent: 80 },
};

export const preparedSantaDebit = {
  transactionId: '80000000-0000-4000-8000-000000000001',
  contributionId: '80000000-0000-4000-8000-000000000002',
};

export function createAutoDebitSupabase({
  allocationError = null,
  existingContribution = null,
  goalPages,
  goals = [baseDueGoal],
  primaryBoundGoalIds = [],
  readExistingContribution = () => existingContribution,
  readSantaCutoff = async () => ({
    data: '2026-12-25T23:00:00+00:00',
    error: null,
  }),
}: {
  allocationError?: { message: string } | null;
  existingContribution?: ExistingContributionRow | null;
  goalPages?: DueSavingsGoalRow[][];
  goals?: DueSavingsGoalRow[];
  primaryBoundGoalIds?: string[];
  readExistingContribution?: () => ExistingContributionRow | null;
  readSantaCutoff?: () => Promise<{
    data: string | null;
    error: { message: string } | null;
  }>;
} = {}) {
  const transactionInsertSingle = vi.fn().mockResolvedValue({
    data: { id: 'txn-1' },
    error: null,
  });
  const contributionInsertSingle = vi.fn().mockResolvedValue({
    data: { id: 'contribution-1' },
    error: null,
  });
  const transactionUpdateEq = vi
    .fn()
    .mockResolvedValue({ data: null, error: null });
  const contributionUpdateEq = vi
    .fn()
    .mockResolvedValue({ data: null, error: null });
  const transactionUpdate = vi
    .fn()
    .mockReturnValue({ eq: transactionUpdateEq });
  const contributionUpdate = vi
    .fn()
    .mockReturnValue({ eq: contributionUpdateEq });
  const transactionInsert = vi.fn().mockReturnValue({
    select: vi.fn().mockReturnValue({ single: transactionInsertSingle }),
  });
  const contributionInsert = vi.fn().mockReturnValue({
    select: vi.fn().mockReturnValue({ single: contributionInsertSingle }),
  });
  const reconciliationInsert = vi
    .fn()
    .mockResolvedValue({ data: null, error: null });
  let goalPageIndex = 0;

  const supabase = {
    from: vi.fn((table: string) => {
      if (table === 'customer_savings_goals') {
        const chain = createChain({ data: goals, error: null });
        chain.range.mockImplementation(() =>
          Promise.resolve({
            data: goalPages?.[goalPageIndex++] ?? goals,
            error: null,
          })
        );
        return chain;
      }

      if (table === 'customer_savings_contributions') {
        return {
          eq: vi.fn().mockReturnThis(),
          insert: contributionInsert,
          maybeSingle: vi.fn(async () => ({
            data: readExistingContribution(),
            error: null,
          })),
          select: vi.fn().mockReturnThis(),
          update: contributionUpdate,
        };
      }

      if (table === 'transactions') {
        return {
          eq: vi.fn().mockReturnThis(),
          insert: transactionInsert,
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          select: vi.fn().mockReturnThis(),
          update: transactionUpdate,
        };
      }

      if (table === 'reconciliation_review') {
        return { insert: reconciliationInsert };
      }

      return createChain({ data: null, error: null });
    }),
    rpc: vi.fn(
      (
        name: string,
        args?: { p_action?: string; p_dispatch_receipt?: string | null }
      ) => {
        if (name === 'retire_expired_prior_day_santa_debits')
          return Promise.resolve({ data: 0, error: null });
        if (name === 'claim_stale_santa_debit_reviews')
          return Promise.resolve({ data: [], error: null });
        if (name === 'savings_goal_ids_bound_to_primary')
          return Promise.resolve({ data: primaryBoundGoalIds, error: null });
        if (name === 'get_santa_savings_auto_debit_cutoff')
          return readSantaCutoff();
        if (name === 'prepare_santa_savings_auto_debit')
          return Promise.resolve({ data: preparedSantaDebit, error: null });
        if (name === 'authorize_santa_savings_auto_debit')
          return Promise.resolve({
            data: {
              outcome: 'dispatch_authorized',
              cutoff: '2026-12-25T23:00:00Z',
              dispatchReceipt: args?.p_dispatch_receipt,
            },
            error: null,
          });
        if (name === 'transition_santa_savings_auto_debit') {
          return Promise.resolve({
            data: {
              outcome: args?.p_action === 'recover' ? 'unchanged' : 'cancelled',
            },
            error: null,
          });
        }
        return Promise.resolve({
          data: [
            {
              contribution_id: 'contribution-1',
              goal_current_amount: '120000',
              goal_status: 'active',
              success: true,
              wallet_balance: '0',
              wallet_transaction_id: 'wallet-debit-1',
            },
          ],
          error: allocationError,
        });
      }
    ),
  };

  return {
    contributionInsert,
    contributionUpdate,
    contributionUpdateEq,
    reconciliationInsert,
    supabase,
    transactionInsert,
    transactionUpdate,
    transactionUpdateEq,
  };
}
