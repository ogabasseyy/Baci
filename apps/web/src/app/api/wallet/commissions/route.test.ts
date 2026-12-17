import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID as merchantId } from '@/config/ogabassey';
import { GET, POST } from './route';

const { execute, owner, csrf } = vi.hoisted(() => ({
  execute: vi.fn(),
  owner: vi.fn(),
  csrf: vi.fn(),
}));
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: async () => ({ user: { id: 'owner' }, supabase: {} }),
}));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: owner,
}));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: csrf }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ allowed: true }),
}));
vi.mock('@/lib/piggyvest/primary-wallet-runtime', () => ({
  readPrimaryWalletRuntime: () => ({
    onboarding: { merchantId, environment: 'staging' },
  }),
}));
vi.mock('@/lib/piggyvest/primary-wallet-executor', () => ({
  createPrimaryWalletExecutor: () => execute,
}));
const id = '12090001-0000-4000-8000-000000000001';
function request(body?: object) {
  return new NextRequest(
    'https://usebaci.com/api/wallet/commissions',
    body ? { method: 'POST', body: JSON.stringify(body) } : {}
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('PIGGYVEST_COMMISSION_PAYOUTS', '');
  owner.mockResolvedValue({ merchantId, staffAccess: { isOwner: true } });
  csrf.mockResolvedValue({ valid: true });
});
it('denies staff, other stores and cross-site changes before reading payouts', async () => {
  owner
    .mockResolvedValueOnce({ merchantId, staffAccess: { isOwner: false } })
    .mockResolvedValueOnce({
      merchantId: 'elsewhere',
      staffAccess: { isOwner: true },
    });
  expect((await GET(request())).status).toBe(403);
  expect((await GET(request())).status).toBe(403);
  csrf.mockResolvedValueOnce({ valid: false });
  expect((await POST(request({ action: 'reject', id }))).status).toBe(403);
  expect(execute).not.toHaveBeenCalled();
});
it('prevents approval while disabled before reading destination material', async () => {
  expect(
    (await POST(request({ action: 'approve', id, amount: 500000 }))).status
  ).toBe(409);
  expect(execute).not.toHaveBeenCalled();
});
it('does not pass through private fields or let the browser set the destination', async () => {
  execute.mockResolvedValueOnce({
    rows: [
      {
        result: {
          items: [
            {
              id,
              amount: 500000,
              orders: [],
              state: 'requested',
              bank: null,
              tail: null,
              handle: 'ADA',
              name: 'Ada',
              requestedAt: '2026-12-17',
              sealed: 'private',
            },
          ],
        },
      },
    ],
  });
  const response = await GET(request());
  expect(await response.text()).not.toContain('private');
  expect(
    (await POST(request({ action: 'reject', id, account: '1234567890' })))
      .status
  ).toBe(400);
  expect(execute).toHaveBeenCalledTimes(1);
});

it('requires a separate expense wallet before enabling payouts', async () => {
  vi.stubEnv('PIGGYVEST_COMMISSION_PAYOUTS', 'test');
  vi.stubEnv('PIGGYVEST_COMMISSION_WALLET_ID', 'source');
  vi.stubEnv('COMMISSION_DESTINATION_KEY', 'aa'.repeat(32));
  vi.stubEnv('REFUND_ACCOUNT_VERIFICATION', 'test');
  vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test_fixture');
  execute.mockResolvedValue({ rows: [{ result: { items: [] } }] });
  for (const expense of ['', 'source', 'expense']) {
    vi.stubEnv('PIGGYVEST_COMMISSION_EXPENSE_WALLET_ID', expense);
    expect(await (await GET(request())).json()).toEqual({
      items: [],
      enabled: expense === 'expense',
    });
  }
  vi.unstubAllEnvs();
});
