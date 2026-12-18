import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID as merchantId } from '@/config/ogabassey';
import { PRIMARY_WALLET_STATEMENTS as statements } from '@/lib/piggyvest/primary-wallet-statements';
import { refundAccountDigest } from '@/lib/piggyvest/refund-account';
import { GET, POST } from './route';

const mocks = vi.hoisted(() => ({
  runtime: vi.fn(),
  auth: vi.fn(),
  csrf: vi.fn(),
  limit: vi.fn(),
  execute: vi.fn(),
  banks: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/piggyvest/primary-wallet-runtime', () => ({
  readPrimaryWalletRuntime: mocks.runtime,
}));
vi.mock('@/lib/api-auth', () => ({ authenticateApiRequest: mocks.auth }));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: mocks.csrf }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: mocks.limit }));
vi.mock('@/lib/paystack', () => ({ getBanks: mocks.banks }));
vi.mock('@/lib/piggyvest/primary-wallet-executor', () => ({
  createPrimaryWalletExecutor: () => mocks.execute,
}));
const url =
  'https://ogabassey.com/api/storefront/customer/wallet/refund-account';
const userId = 'f4f01e61-691f-494a-a895-872f17f8e55e';
const customerId = 'e648eb14-928a-427b-9719-b105f6d4b8b4';
const email = 'ada@example.test';
const scope = {
  merchantId,
  customerId,
  userId,
  integrationId: 'integration',
  businessId: 'business',
  environment: 'staging' as const,
};
const fingerprintKey = 'a'.repeat(32);
const input = {
  account: '1234567789',
  bank: '007',
  bvn: '12345678901',
  first: 'Ada',
  last: 'Johnson',
  consent: true,
};
const payout = { action: 'payout', account: input.account };
function signIn(profile: object = {}) {
  const row = {
    id: customerId,
    merchant_id: merchantId,
    user_id: userId,
    email,
    first_name: 'Ada',
    last_name: 'Johnson',
    phone: '08000000000',
    ...profile,
  };
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
  };
  mocks.auth.mockResolvedValue({
    user: { id: userId, email, email_confirmed_at: '2026-10-01T00:00:00Z' },
    supabase: { from: () => query },
  });
}
function submit(body: object) {
  return POST(
    new NextRequest(url, { method: 'POST', body: JSON.stringify(body) })
  );
}
function results(...values: object[]) {
  for (const result of values)
    mocks.execute.mockResolvedValueOnce({ rows: [{ result }] });
}
beforeEach(() => {
  vi.stubGlobal('fetch', mocks.fetch);
  vi.stubEnv('REFUND_ACCOUNT_VERIFICATION', 'test');
  vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test_fixture');
  vi.stubEnv('COMMISSION_DESTINATION_KEY', 'ab'.repeat(32));
  mocks.runtime.mockReturnValue({ onboarding: { ...scope, fingerprintKey } });
  mocks.csrf.mockResolvedValue({ valid: true });
  mocks.limit.mockResolvedValue({ allowed: true });
  signIn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it('keeps registration disabled without the wallet runtime', async () => {
  mocks.runtime.mockReturnValue(null);
  expect(await (await GET(new NextRequest(url))).json()).toEqual({
    state: 'disabled',
  });
  expect((await submit(input)).status).toBe(403);
});
it('requires authentication, CSRF, rate limit and matching ownership', async () => {
  mocks.auth.mockResolvedValueOnce({ error: 'unauthorized' });
  expect((await GET(new NextRequest(url))).status).toBe(401);
  mocks.auth.mockResolvedValueOnce({ error: 'unauthorized' });
  expect((await submit(input)).status).toBe(401);
  mocks.csrf.mockResolvedValueOnce({ valid: false });
  expect((await submit(payout)).status).toBe(403);
  mocks.limit.mockResolvedValueOnce({ allowed: false });
  expect((await submit(input)).status).toBe(429);
  signIn({ user_id: 'other' });
  expect((await submit(payout)).status).toBe(403);
  expect(mocks.execute).not.toHaveBeenCalled();
  expect(mocks.fetch).not.toHaveBeenCalled();
});
it('rejects invalid enrollment and missing consent before dispatch', async () => {
  expect((await submit({ ...input, consent: false })).status).toBe(400);
  expect((await submit({ ...payout, account: 'short' })).status).toBe(400);
  expect(mocks.execute).not.toHaveBeenCalled();
  expect(mocks.fetch).not.toHaveBeenCalled();
});
it('requires the original onboarding profile for new bank verification', async () => {
  signIn({ phone: null });
  expect((await submit(input)).status).toBe(403);
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(mocks.execute).not.toHaveBeenCalled();
});
it('dispatches verification after binding the customer and returns only masked status', async () => {
  results({ state: 'claimed' }, { state: 'bound' });
  mocks.fetch
    .mockResolvedValueOnce(
      Response.json({
        status: true,
        data: { email, customer_code: 'CUS_fixture' },
      })
    )
    .mockResolvedValueOnce(Response.json({ status: true }));
  const response = await submit(input);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ state: 'pending', tail: '789' });
  expect(mocks.execute).toHaveBeenLastCalledWith(statements.refundAccount, [
    JSON.stringify(scope),
    JSON.stringify({ action: 'bind', customer: 'CUS_fixture' }),
  ]);
  expect(mocks.fetch).toHaveBeenLastCalledWith(
    'https://api.paystack.co/customer/CUS_fixture/identification',
    expect.objectContaining({ method: 'POST' })
  );
});
it('reads verified status after a confirmed email change', async () => {
  signIn({ email: 'old@example.test' });
  results({ state: 'verified', tail: '789' }, { ready: true });
  const response = await GET(new NextRequest(url));
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.json()).toEqual({
    state: 'verified',
    tail: '789',
    payoutReady: true,
  });
});
it('enrolls only a verified destination even when the profile phone was cleared', async () => {
  signIn({ phone: null });
  results(
    { state: 'verified', tail: '789' },
    { ready: false, bank: input.bank },
    { ready: true }
  );
  const response = await submit(payout);
  expect(await response.json()).toEqual({
    state: 'verified',
    tail: '789',
    payoutReady: true,
  });
  const [statement, [owner, cmd]] = mocks.execute.mock.calls[2];
  expect(statement).toBe(statements.commissionDestination);
  expect(JSON.parse(owner)).toEqual(scope);
  expect(JSON.parse(cmd)).toEqual({
    digest: refundAccountDigest(
      fingerprintKey,
      scope,
      input.bank,
      input.account
    ),
    sealed: expect.any(String),
  });
  expect(mocks.fetch).not.toHaveBeenCalled();
});
it('does not enroll an unverified account', async () => {
  results({ state: 'pending' });
  expect((await submit(payout)).status).toBe(403);
  expect(mocks.execute).toHaveBeenCalledTimes(1);
});
it('returns a safe failure when the provider is unavailable', async () => {
  results({ state: 'claimed' });
  mocks.fetch.mockRejectedValueOnce(new Error('private provider details'));
  const response = await submit(input);
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ state: 'unconfirmed' });
});
