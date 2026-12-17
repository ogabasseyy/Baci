import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { GET, POST } from './route';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/piggyvest/primary-wallet-runtime', () => ({
  readPrimaryWalletRuntime: () => null,
}));
vi.mock('@/lib/api-auth', () => ({ authenticateApiRequest: vi.fn() }));
vi.mock('@/lib/paystack', () => ({ getBanks: vi.fn() }));
it('keeps registration disabled without the wallet runtime', async () => {
  const req = new NextRequest(
    'https://ogabassey.com/api/storefront/customer/wallet/refund-account'
  );
  expect(await (await GET(req)).json()).toEqual({ state: 'disabled' });
  expect((await POST(req)).status).toBe(403);
});
