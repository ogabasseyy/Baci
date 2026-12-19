import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID as merchantId } from '@/config/ogabassey';
import { processRefund } from '@/lib/piggyvest/bank-refund';
import { PRIMARY_WALLET_STATEMENTS } from '@/lib/piggyvest/primary-wallet-statements';
import { GET, POST } from './route';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  csrf: vi.fn(),
  limit: vi.fn(),
  identity: vi.fn(),
  runtime: vi.fn(),
  drain: vi.fn(),
  config: vi.fn(),
  lookup: vi.fn(),
  send: vi.fn(),
  execute: vi.fn(),
  verify: vi.fn(),
  digest: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ authenticateApiRequest: mocks.auth }));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: mocks.csrf }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: mocks.limit }));
vi.mock('@/lib/piggyvest/primary-wallet-runtime', () => ({
  readPrimaryWalletRuntime: mocks.runtime,
  readPrimaryWalletRuntimeDrain: mocks.drain,
}));
vi.mock('@/lib/piggyvest/primary-wallet-identity', () => ({
  resolvePrimaryWalletIdentity: mocks.identity,
}));
vi.mock('@/lib/piggyvest/primary-wallet-executor', () => ({
  createPrimaryWalletExecutor: () => mocks.execute,
}));
vi.mock('@/lib/piggyvest/refund-account', () => ({
  refundConfig: mocks.config,
  refundAccountDigest: () => 'match',
}));
vi.mock('@/lib/piggyvest/transfers', () => ({
  queryTransactionStatus: mocks.lookup,
  transferToBank: mocks.send,
}));
vi.mock('@/lib/piggyvest/goal-pin-verify', () => ({
  verifyGoalPin: mocks.verify,
}));
vi.mock('@/lib/wallet-pin/wallet-pin-kdf', () => ({
  deriveWalletPinIdempotencyDigest: mocks.digest,
}));
vi.mock('@/lib/paystack', () => ({ getBanks: vi.fn() }));
type BankRefundModule = typeof import('@/lib/piggyvest/bank-refund');
vi.mock('@/lib/piggyvest/bank-refund', async (importOriginal) => {
  const real = await importOriginal<BankRefundModule>();
  return { ...real, processRefund: vi.fn(real.processRefund) };
});
const identity = { merchantId, customerId: 'customer', userId: 'user' };
const onboarding = {
  merchantId,
  environment: 'staging',
  integrationId: 'integration',
  businessId: 'business',
};
const id = 'da62a3fb-3c3f-4556-8188-548c7ad73375';
const url = 'https://ogabassey.com/api/storefront/customer/wallet/bank-refund';
function submit(body: object = { action: 'request', id }) {
  return POST(
    new NextRequest(url, { method: 'POST', body: JSON.stringify(body) })
  );
}
beforeEach(() => {
  vi.stubEnv('PIGGYVEST_BANK_REFUNDS', 'test');
  mocks.runtime.mockReturnValue({ onboarding });
  mocks.config.mockReturnValue('test');
  mocks.auth.mockResolvedValue({ user: { id: 'user' }, supabase: {} });
  mocks.identity.mockResolvedValue(identity);
  mocks.csrf.mockResolvedValue({ valid: true });
  mocks.limit.mockResolvedValue({ allowed: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
it('refuses live environments and missing runtimes before authentication', async () => {
  mocks.runtime.mockReturnValueOnce({
    onboarding: { ...onboarding, environment: 'production' },
  });
  expect((await submit()).status).toBe(403);
  mocks.runtime.mockReturnValue(null);
  expect(await (await GET(new NextRequest(url))).json()).toEqual({
    state: 'disabled',
  });
  expect((await submit()).status).toBe(403);
  expect(mocks.auth).not.toHaveBeenCalled();
});
it('requires authentication, CSRF, rate limit and customer ownership', async () => {
  mocks.auth.mockResolvedValueOnce({ error: 'unauthorized' });
  expect((await submit()).status).toBe(401);
  mocks.csrf.mockResolvedValueOnce({ valid: false });
  expect((await submit()).status).toBe(403);
  mocks.limit.mockResolvedValueOnce({ allowed: false });
  expect((await submit()).status).toBe(429);
  mocks.identity.mockResolvedValueOnce(null);
  expect((await submit()).status).toBe(403);
  expect(processRefund).not.toHaveBeenCalled();
  expect(mocks.execute).not.toHaveBeenCalled();
});
it('rejects submitted scope overrides', async () => {
  expect(
    (await submit({ action: 'request', id, customerId: 'other' })).status
  ).toBe(400);
  expect(processRefund).not.toHaveBeenCalled();
});
it('lists and dispatches refunds within the authenticated wallet', async () => {
  mocks.execute
    .mockResolvedValueOnce({ rows: [{ result: { items: [] } }] })
    .mockResolvedValueOnce({ rows: [{ result: { state: 'review' } }] });
  const list = await GET(new NextRequest(url));
  expect(await list.json()).toEqual({ items: [] });
  expect(list.headers.get('cache-control')).toContain('no-store');
  const response = await submit();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ state: 'review' });
  expect(mocks.identity).toHaveBeenCalledWith({
    merchantId,
    user: { id: 'user' },
    supabase: {},
    forOnboarding: false,
  });
  expect(mocks.execute).toHaveBeenLastCalledWith(
    PRIMARY_WALLET_STATEMENTS.bankRefund,
    [
      JSON.stringify({
        ...identity,
        integrationId: 'integration',
        businessId: 'business',
        environment: 'staging',
      }),
      JSON.stringify({ action: 'request', id }),
    ]
  );
});
it('binds the PIN proof to the refund, user and amount', async () => {
  mocks.digest.mockReturnValue('digest');
  mocks.verify
    .mockResolvedValueOnce({ status: 'incorrect' })
    .mockResolvedValueOnce({ status: 'verified', proof: 'proof' });
  vi.mocked(processRefund).mockResolvedValueOnce({ state: 'blocked' });
  await submit({ action: 'confirm', id, account: '0123456789', pin: '1234' });
  const { proof } = vi.mocked(processRefund).mock.calls[0][0];
  expect(await proof('1234', id, 650000)).toBeNull();
  expect(await proof('1234', id, 650000)).toBe('proof');
  expect(mocks.digest).toHaveBeenCalledWith(`refund:${id}`);
  expect(mocks.verify).toHaveBeenCalledWith(
    expect.objectContaining({
      merchantId,
      userId: 'user',
      pin: '1234',
      binding: {
        purpose: 'bank_refund',
        amountKobo: 650000,
        idempotencyKeySha256: 'digest',
      },
    })
  );
});
it('reports an unconfirmed outcome without leaking dependency errors', async () => {
  mocks.execute.mockRejectedValue(new Error('private details'));
  const response = await submit();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ state: 'unconfirmed' });
});

it('checks an in-flight refund without requiring onboarding contact fields', async () => {
  mocks.identity.mockImplementation(({ forOnboarding }) =>
    forOnboarding ? null : identity
  );
  mocks.execute.mockResolvedValueOnce({
    rows: [{ result: { state: 'paid' } }],
  });
  const response = await submit({ action: 'check', id });
  expect(await response.json()).toEqual({ state: 'paid' });
});
it.each([
  'flag off',
  'verification drain',
  'wallet off',
])('only reconciles existing transfers with %s', async (mode) => {
  if (mode === 'flag off') vi.stubEnv('PIGGYVEST_BANK_REFUNDS', undefined);
  if (mode === 'verification drain') mocks.config.mockReturnValue(null);
  if (mode === 'wallet off') mocks.runtime.mockReturnValue(null);
  mocks.drain.mockReturnValue({ onboarding });
  const item = { id, amount: 650000, date: '2026-12-17', state: 'processing' };
  mocks.execute
    .mockResolvedValueOnce({
      rows: [
        {
          result: {
            items: [
              item,
              { ...item, state: 'available' },
              { ...item, state: 'approved' },
            ],
          },
        },
      ],
    })
    .mockResolvedValueOnce({
      rows: [
        {
          result: {
            ...item,
            bank: '007',
            bankCode: '123',
            bankName: 'Bank',
            digest: 'match',
            customer: 'c',
            wallet: 'wallet',
          },
        },
      ],
    })
    .mockResolvedValueOnce({ rows: [{ result: { state: 'paid' } }] });
  mocks.lookup.mockResolvedValue({
    reference: `refund-${id}`,
    recipient: '0123456789',
    bank: 'Bank',
    amount: item.amount,
    status: 'success',
  });
  expect(await (await GET(new NextRequest(url))).json()).toEqual({
    items: [item],
  });
  expect((await submit()).status).toBe(403);
  expect(
    (
      await submit({
        action: 'confirm',
        id,
        account: '0123456789',
        pin: '1234',
      })
    ).status
  ).toBe(403);
  expect(await (await submit({ action: 'check', id })).json()).toEqual({
    state: 'paid',
  });
  expect(mocks.lookup).toHaveBeenCalledWith(expect.anything(), {
    reference: `refund-${id}`,
    walletId: 'wallet',
  });
  expect(
    mocks.execute.mock.calls.map(([, args]) => JSON.parse(args[1]).action)
  ).toEqual(['list', 'read', 'paid']);
  expect(mocks.send).not.toHaveBeenCalled();
  expect(mocks.verify).not.toHaveBeenCalled();
});
