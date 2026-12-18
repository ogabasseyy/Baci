import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID as merchantId } from '@/config/ogabassey';
import { primaryWalletOnboardingFingerprints } from '@/lib/piggyvest/primary-wallet-onboarding-fingerprint';
import { PRIMARY_WALLET_STATEMENTS as statements } from '@/lib/piggyvest/primary-wallet-statements';
import { refundAccountDigest } from '@/lib/piggyvest/refund-account';
import { GET, POST } from './route';

const mocks = vi.hoisted(() => ({
  runtime: vi.fn(),
  drain: vi.fn(),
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
  readPrimaryWalletRuntimeDrain: mocks.drain,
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
  mocks.runtime.mockReturnValue({
    providerToken: 'fixture',
    onboarding: { ...scope, fingerprintKey },
  });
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
const identifier = `baci:integration:${customerId}`;
const customer = {
  id: 'provider',
  third_party_identifier: identifier,
  name: 'Original Name',
  email: 'original@example.test',
  phone: '2348000000000',
};
function listing(edges: object[] = [customer], hasNextPage = false) {
  return Response.json({
    status: true,
    message: 'OK',
    data: { paginatedPayload: { edges, pageInfo: { hasNextPage } } },
  });
}
it.each([
  listing([], false),
  listing([customer], true),
  listing([customer, customer]),
  listing([{ ...customer, third_party_identifier: 'other' }]),
])('does not dispatch for an incomplete or unrelated PiggyVest lookup', async (response) => {
  results({ state: 'available' });
  mocks.fetch.mockResolvedValueOnce(response);
  expect(await (await submit(input)).json()).toEqual({ state: 'review' });
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
  expect(mocks.execute).toHaveBeenCalledTimes(1);
});
it('does not contact either provider for a pending verification', async () => {
  results({ state: 'pending', tail: '789' });
  expect(await (await submit(input)).json()).toEqual({
    state: 'pending',
    tail: '789',
  });
  expect(mocks.fetch).not.toHaveBeenCalled();
});
it('uses the wallet signup details after a name, phone and email change and the current verified email for Paystack', async () => {
  signIn({ phone: null, email: 'previous@example.test', first_name: 'Edited' });
  results({ state: 'available' }, { state: 'claimed' }, { state: 'bound' });
  mocks.fetch.mockResolvedValueOnce(listing());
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
  const lookup = new URL(String(mocks.fetch.mock.calls[0][0]));
  expect(lookup.origin).toBe('https://staging.piggyvest.business');
  expect(lookup.searchParams.get('third_party_identifier')).toBe(identifier);
  const claim = JSON.parse(mocks.execute.mock.calls[1][1][1]);
  const original = primaryWalletOnboardingFingerprints({
    key: fingerprintKey,
    scope,
    identity: { ...customer, bvn: input.bvn, phone: '08000000000' },
  });
  expect(claim.providerId).toBe('provider');
  expect(Object.values(claim)).toEqual(
    expect.arrayContaining([original.current, original.legacy])
  );
  expect(JSON.parse(mocks.fetch.mock.calls[1][1].body)).toEqual({ email });
  for (const value of [
    input.bvn,
    input.account,
    customer.email,
    customer.name,
    customer.phone,
  ])
    expect(JSON.stringify(mocks.execute.mock.calls)).not.toContain(value);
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
  results({ state: 'available' });
  mocks.fetch.mockRejectedValueOnce(new Error('private provider details'));
  const response = await submit(input);
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ state: 'unconfirmed' });
});
it('keeps the verified staging account visible for refund checks during drain without enabling enrollment', async () => {
  mocks.runtime.mockReturnValue(null);
  mocks.drain.mockReturnValue({ onboarding: { ...scope, fingerprintKey } });
  vi.stubEnv('REFUND_ACCOUNT_VERIFICATION', 'drain');
  results({ state: 'verified', tail: '789' }, { state: 'available' });
  expect(await (await GET(new NextRequest(url))).json()).toEqual({
    state: 'verified',
    tail: '789',
  });
  expect(await (await GET(new NextRequest(url))).json()).toEqual({
    state: 'disabled',
  });
  expect((await submit(payout)).status).toBe(403);
  expect((await submit(input)).status).toBe(403);
  expect(mocks.execute).toHaveBeenCalledTimes(2);
  expect(mocks.fetch).not.toHaveBeenCalled();
});
