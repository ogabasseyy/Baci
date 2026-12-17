import { expect, it, vi } from 'vitest';
import { processRefund, refundInput } from './bank-refund';
import { refundAccountDigest } from './refund-account';
import { listBanks, queryTransactionStatus, transferToBank } from './transfers';
import { retrievePiggyvestWallet } from './wallets';

vi.mock('@/lib/paystack', () => ({
  getBanks: async () => [{ code: '007', name: 'Bank' }],
}));
vi.mock('./transfers', () => ({
  listBanks: vi.fn(async () => [{ name: 'Bank', code: '123' }]),
  resolveAccountName: async () => ({ account_name: 'Test User' }),
  transferToBank: vi.fn(),
  queryTransactionStatus: vi.fn(),
}));
vi.mock('./wallets', () => ({
  retrievePiggyvestWallet: vi.fn(async () => ({
    id: 'wallet',
    api_customer_id: 'customer',
    business_id: 'shop',
    currency: 'NGN',
    balance: 150000,
    status: 'active',
    is_frozen: false,
    has_an_active_lien: false,
  })),
}));
const id = '12090001-0000-4000-8000-000000000001';
const input = {
  action: 'confirm' as const,
  id,
  account: '0123456789',
  pin: '1234',
};
const scope = {
  customerId: 'c',
  integrationId: 'i',
  businessId: 'shop',
  merchantId: 'm',
  userId: 'u',
  environment: 'staging' as const,
};
function fixture() {
  const record = {
    state: 'approved',
    amount: 150000,
    wallet: 'wallet',
    customer: 'customer',
    bank: '007',
    bankCode: '123',
    bankName: 'Bank',
    digest: refundAccountDigest('secret', scope, '007', input.account),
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
    proof: vi.fn(async (): Promise<string | null> => 'proof'),
  };
}
it('rejects caller money fields and wrong account even with the same last digits', async () => {
  expect(refundInput.safeParse({ ...input, amount: 1 }).success).toBe(false);
  const ctx = fixture();
  expect(await processRefund(ctx, { ...input, account: '1123456789' })).toEqual(
    { state: 'blocked' }
  );
  expect(ctx.proof).not.toHaveBeenCalled();
  expect(transferToBank).not.toHaveBeenCalled();
});
it('requires a PIN and an exclusive claim', async () => {
  const ctx = fixture();
  ctx.proof.mockResolvedValueOnce(null);
  expect(await processRefund(ctx, input)).toEqual({ state: 'blocked' });
  ctx.store
    .mockResolvedValueOnce(ctx.record)
    .mockResolvedValueOnce({ state: 'processing' });
  expect(await processRefund(ctx, input)).toEqual({ state: 'processing' });
  expect(transferToBank).not.toHaveBeenCalled();
});
it('holds an ambiguous submission and checks the same reference without resending', async () => {
  const ctx = fixture();
  vi.mocked(transferToBank).mockRejectedValueOnce(new Error('timeout'));
  expect(await processRefund(ctx, input)).toEqual({ state: 'processing' });
  expect(transferToBank).toHaveBeenCalledWith(
    { token: 'test', baseUrl: 'https://staging.piggyvest.business' },
    expect.objectContaining({
      accountNumber: input.account,
      sourceWalletId: 'wallet',
      bankCode: '123',
      amountKobo: 150000,
      reference: `refund-${id}`,
    })
  );
  ctx.record.state = 'processing';
  const result = {
    reference: `refund-${id}`,
    amount: 150000,
    status: 'success' as const,
    recipient: input.account,
    bank: 'Bank',
    created_at: '2026-12-17T12:00:00Z',
  };
  vi.mocked(queryTransactionStatus)
    .mockResolvedValueOnce({ ...result, amount: 1 })
    .mockResolvedValueOnce({ ...result, recipient: '1123456789' })
    .mockResolvedValueOnce(result);
  for (const state of ['processing', 'processing', 'paid'])
    expect(await processRefund(ctx, { action: 'check', id })).toEqual({
      state,
    });
  expect(transferToBank).toHaveBeenCalledTimes(1);
});
it('blocks a different verified bank and refuses production', async () => {
  const ctx = fixture();
  ctx.record.bank = '008';
  ctx.record.digest = refundAccountDigest(
    'secret',
    scope,
    '008',
    input.account
  );
  expect(await processRefund(ctx, input)).toEqual({ state: 'blocked' });
  expect(
    await processRefund(
      { ...ctx, scope: { ...scope, environment: 'production' } },
      input
    )
  ).toEqual({ state: 'blocked' });
});

it('blocks ambiguous bank mappings before a claim', async () => {
  const ctx = fixture();
  vi.mocked(transferToBank).mockClear().mockResolvedValue({ accepted: true });
  vi.mocked(listBanks).mockResolvedValueOnce([
    { name: 'Bank', code: '123' },
    { name: 'Other', code: '123' },
  ]);
  expect(await processRefund(ctx, input)).toEqual({ state: 'blocked' });
  expect(ctx.store).toHaveBeenCalledTimes(1);
});

it.each([
  { is_frozen: true },
  { has_an_active_lien: true },
])('refuses a restricted refund wallet %o', async (restriction) => {
  const ctx = fixture();
  vi.mocked(transferToBank).mockClear().mockResolvedValue({ accepted: true });
  vi.mocked(retrievePiggyvestWallet).mockResolvedValueOnce({
    ...(await retrievePiggyvestWallet({ token: 'test' }, 'wallet')),
    ...restriction,
  });
  expect(await processRefund(ctx, input)).toEqual({ state: 'blocked' });
  expect(transferToBank).not.toHaveBeenCalled();
});
