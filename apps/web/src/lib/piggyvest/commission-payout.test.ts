import { expect, it, vi } from 'vitest';
import {
  commissionInput,
  processCommission,
  sealDestination,
} from './commission-payout';
import { refundAccountDigest } from './refund-account';
import { queryTransactionStatus, transferToBank } from './transfers';
import { retrievePiggyvestWallet } from './wallets';

vi.mock('@/lib/paystack', () => ({
  getBanks: async () => [{ code: '007', name: 'Bank' }],
}));
vi.mock('./transfers', () => ({
  listBanks: async () => [{ name: 'Bank', code: '123' }],
  resolveAccountName: async () => ({ account_name: 'Test User' }),
  transferToBank: vi.fn(),
  queryTransactionStatus: vi.fn(),
}));
vi.mock('./wallets', () => ({
  retrievePiggyvestWallet: vi.fn(async () => ({
    id: 'business',
    business_id: 'shop',
    currency: 'NGN',
    balance: 550000,
    status: 'active',
  })),
}));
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
  vi.mocked(retrievePiggyvestWallet).mockResolvedValueOnce({
    ...(await retrievePiggyvestWallet({ token: 'test' }, 'business')),
    api_customer_id: 'customer',
  });
  expect(await processCommission(ctx, input)).toBe('blocked');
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
