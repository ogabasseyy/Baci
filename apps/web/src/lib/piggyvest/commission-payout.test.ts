import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PiggyvestApiError } from './client';
import {
  commissionInput,
  processCommission,
  sealDestination,
} from './commission-payout';
import { matchPayoutBank } from './match-payout-bank';
import { refundAccountDigest } from './refund-account';
import { queryTransactionStatus, transferToBank } from './transfers';

vi.mock('@/lib/paystack', () => ({
  getBanks: async () => [{ code: '007', name: 'Bank' }],
}));
vi.mock('./transfers', () => ({
  listBanks: async () => [{ name: 'Bank', code: '123' }],
  resolveAccountName: async () => ({ account_name: 'Test User' }),
  transferToBank: vi.fn(),
  queryTransactionStatus: vi.fn(),
}));
const business = {
  id: 'business',
  business_id: 'shop',
  branch_id: 'main',
  type: 'api',
  api_customer_id: null,
  currency: 'NGN',
  balance: 550000,
  status: 'active',
  is_frozen: false,
  has_an_active_lien: false,
};
const expense = { ...business, id: 'expense', type: 'expense', balance: 50000 };
function response(data: unknown) {
  return Response.json({ status: true, message: 'ok', data });
}
const lookup = vi.fn(async (url: string) =>
  response(url.endsWith('/expense') ? expense : business)
);
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', lookup);
});
afterEach(() => {
  vi.unstubAllGlobals();
});
const id = '12090001-0000-4000-8000-000000000001';
const scope = {
  customerId: 'c',
  integrationId: 'i',
  businessId: 'shop',
  merchantId: 'm',
  userId: 'u',
  environment: 'staging' as const,
};
const input = { action: 'approve' as const, id, amount: 550000 };
const account = '0123456789';
function fixture() {
  const digest = refundAccountDigest('secret', scope, '007', account);
  const key = Buffer.alloc(32, 5);
  const record = {
    state: 'requested',
    amount: 550000,
    bank: '007',
    bankName: 'Bank',
    digest,
    customerId: 'c',
    source: 'business',
    sealed: sealDestination(key, digest, account),
  };
  const store = vi.fn(
    async (cmd: Record<string, string>): Promise<unknown> =>
      cmd.action === 'read'
        ? record
        : { state: cmd.action === 'claim' ? 'claimed' : cmd.action }
  );
  return {
    record,
    store,
    scope,
    secret: 'secret',
    token: 'test',
    source: 'business',
    expenseId: 'expense',
    key,
  };
}
it('refuses arbitrary recipients, changed amounts and unverified account bindings', async () => {
  expect(commissionInput.safeParse({ ...input, account }).success).toBe(false);
  const ctx = fixture();
  expect(await processCommission(ctx, { ...input, amount: 1 })).toBe('blocked');
  ctx.record.digest = 'wrong';
  await expect(processCommission(ctx, input)).rejects.toThrow();
  expect(transferToBank).not.toHaveBeenCalled();
});
it('refuses a customer wallet or a lost claim', async () => {
  const ctx = fixture();
  lookup.mockResolvedValueOnce(
    response({ ...business, api_customer_id: 'customer' })
  );
  expect(await processCommission(ctx, input)).toBe('source_unavailable');
  ctx.store
    .mockResolvedValueOnce(ctx.record)
    .mockResolvedValueOnce({ state: 'blocked' });
  expect(await processCommission(ctx, input)).toBe('blocked');
  expect(transferToBank).not.toHaveBeenCalled();
});
it('sends once from the business wallet, then reconciles by exact bank, recipient, amount and reference', async () => {
  const ctx = fixture();
  vi.mocked(transferToBank).mockRejectedValueOnce(new Error('timeout'));
  expect(await processCommission(ctx, input)).toBe('processing');
  expect(transferToBank).toHaveBeenCalledWith(
    { token: 'test', baseUrl: 'https://staging.piggyvest.business' },
    expect.objectContaining({
      accountNumber: account,
      sourceWalletId: 'business',
      bankCode: '123',
      amountKobo: 550000,
      reference: `commission-${id}`,
    })
  );
  ctx.record.state = 'processing';
  const result = {
    reference: `commission-${id}`,
    amount: 550000,
    status: 'success' as const,
    recipient: account,
    bank: 'Bank',
    created_at: '2026-12-17T12:00:00Z',
  };
  vi.mocked(queryTransactionStatus)
    .mockResolvedValueOnce({ ...result, recipient: '1123456789' })
    .mockResolvedValueOnce({ ...result, amount: 1 })
    .mockResolvedValueOnce(result);
  for (const state of ['processing', 'processing', 'paid'])
    expect(await processCommission(ctx, { action: 'check', id })).toBe(state);
  expect(transferToBank).toHaveBeenCalledTimes(1);
});
it('maps the verified Paystack GTBank entry to a unique PiggyVest listing only', () => {
  const bank = { name: 'GT Bank', code: 'sandbox' };
  const verified = { name: 'Guaranty Trust Bank', code: '058' };
  expect(matchPayoutBank(verified, [bank])).toEqual(bank);
  expect(
    matchPayoutBank(verified, [bank, { name: 'Other bank', code: bank.code }])
  ).toBeUndefined();
  expect(matchPayoutBank({ ...verified, code: '007' }, [bank])).toBeUndefined();
  expect(
    matchPayoutBank(verified, [bank, { ...verified, code: 'second' }])
  ).toBeUndefined();
  expect(
    matchPayoutBank(verified, [{ name: 'GTMobile', code: 'mobile' }])
  ).toBeUndefined();
});

it('records an explicit bank refusal as failed with no payment or retry', async () => {
  const ctx = fixture();
  vi.mocked(transferToBank)
    .mockClear()
    .mockRejectedValueOnce(
      new PiggyvestApiError(
        'PIGGYVEST_REQUEST_ERROR',
        'Insufficient funds on your transfer fees wallet Expense Profile (Main)',
        400,
        true
      )
    );
  expect(await processCommission(ctx, input)).toBe('failed');
  expect(ctx.store).toHaveBeenLastCalledWith({ action: 'failed', id });
  expect(transferToBank).toHaveBeenCalledTimes(1);
});

it.each([
  { balance: 0 },
  { branch_id: 'other' },
  { business_id: 'other' },
  { type: 'api' },
  { is_frozen: true },
  { has_an_active_lien: true },
  { api_customer_id: 'customer' },
  { id: 'other' },
])('keeps the request available when the fee wallet is unusable %o', async (change) => {
  const ctx = fixture();
  lookup
    .mockResolvedValueOnce(response(business))
    .mockResolvedValueOnce(response({ ...expense, ...change }));
  expect(await processCommission(ctx, input)).toBe('expense_unavailable');
  expect(ctx.store).toHaveBeenCalledTimes(1);
  expect(transferToBank).not.toHaveBeenCalled();
});
it('keeps a delayed transfer locked even if payout wallets are disabled', async () => {
  const ctx = fixture();
  ctx.record.state = 'processing';
  vi.mocked(queryTransactionStatus).mockRejectedValueOnce(
    new PiggyvestApiError(
      'PIGGYVEST_REQUEST_ERROR',
      'Transaction Not Found',
      404
    )
  );
  expect(
    await processCommission(
      { ...ctx, source: null, expenseId: null },
      { action: 'check', id }
    )
  ).toBe('processing');
  expect(ctx.store).toHaveBeenCalledTimes(1);
  expect(lookup).not.toHaveBeenCalled();
  expect(transferToBank).not.toHaveBeenCalled();
});

it('blocks truncated encrypted destinations before any provider lookup', async () => {
  const ctx = fixture();
  ctx.record.sealed = Buffer.from(ctx.record.sealed, 'base64')
    .subarray(0, 24)
    .toString('base64');
  expect(await processCommission(ctx, input)).toBe('blocked');
  expect(lookup).not.toHaveBeenCalled();
  expect(transferToBank).not.toHaveBeenCalled();
});
