import { expect, it, vi } from 'vitest';
import { reconcileStaleSantaDebits } from './customer-savings-auto-debit-reconciliation';
import type { SavingsAutoDebitDatabaseClient } from './customer-savings-auto-debit-types';

const claim = {
  reviewId: '80000000-0000-4000-8000-000000000001',
  transactionId: '80000000-0000-4000-8000-000000000002',
  merchantId: '80000000-0000-4000-8000-000000000003',
  customerId: '80000000-0000-4000-8000-000000000004',
  goalId: '11111111-1111-4111-8111-111111111111',
  reference: 'SVG-111111111111-2026-12-25',
  idempotencyKey: 'savings:11111111-1111-4111-8111-111111111111:2026-12-25',
  amountKobo: 20000,
};
const verified = {
  reference: claim.reference,
  amount: 20000,
  currency: 'NGN',
  status: 'success',
};

function fixture() {
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ data: [claim], error: null })
    .mockResolvedValueOnce({
      data: [{ contribution_id: 'linked-contribution' }],
      error: null,
    })
    .mockResolvedValue({ data: true, error: null });
  return {
    rpc,
    supabase: { rpc } as unknown as SavingsAutoDebitDatabaseClient,
    verify: vi.fn(),
    creditWalletTopUpFn: vi.fn(),
  };
}

it('GET-verifies the original reference and applies only the already settled funds', async () => {
  const args = fixture();
  args.verify.mockResolvedValue({ success: true, data: verified });
  await reconcileStaleSantaDebits(args);
  expect(args.rpc).toHaveBeenNthCalledWith(
    1,
    'claim_stale_santa_debit_reviews'
  );
  expect(args.verify).toHaveBeenCalledExactlyOnceWith(
    claim.reference,
    expect.any(AbortSignal)
  );
  expect(args.creditWalletTopUpFn).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      amount: 200,
      merchantId: claim.merchantId,
      customerId: claim.customerId,
      transactionId: claim.transactionId,
      reference: claim.reference,
    })
  );
  expect(args.rpc).toHaveBeenNthCalledWith(
    2,
    'allocate_customer_savings_contribution',
    expect.objectContaining({
      p_idempotency_key: claim.idempotencyKey,
      p_source_id: claim.transactionId,
    })
  );
  expect(args.rpc).toHaveBeenLastCalledWith('finish_santa_debit_review', {
    p_review_id: claim.reviewId,
    p_outcome: 'settled',
  });
});

it.each([
  { success: false, code: 'HTTP_404' },
  { success: false, code: 'NETWORK_ERROR' },
  { success: true, data: { ...verified, status: 'pending' } },
  { success: true, data: { ...verified, amount: 1 } },
  { success: true, data: { ...verified, reference: 'unexpected' } },
  { success: true, data: null },
])('leaves uncertain or mismatched Paystack evidence open', async (result) => {
  const args = fixture();
  args.verify.mockResolvedValue(result);
  await reconcileStaleSantaDebits(args);
  expect(args.verify).toHaveBeenCalledOnce();
  expect(args.rpc).toHaveBeenCalledExactlyOnceWith(
    'claim_stale_santa_debit_reviews'
  );
  expect(args.creditWalletTopUpFn).not.toHaveBeenCalled();
});

it('finalizes an explicitly verified failure without a wallet credit', async () => {
  const args = fixture();
  args.rpc
    .mockReset()
    .mockResolvedValueOnce({ data: [claim], error: null })
    .mockResolvedValueOnce({ data: true, error: null });
  args.verify.mockResolvedValue({
    success: true,
    data: { ...verified, status: 'failed' },
  });
  await reconcileStaleSantaDebits(args);
  expect(args.rpc).toHaveBeenLastCalledWith('finish_santa_debit_review', {
    p_review_id: claim.reviewId,
    p_outcome: 'failed',
  });
  expect(args.creditWalletTopUpFn).not.toHaveBeenCalled();
});
