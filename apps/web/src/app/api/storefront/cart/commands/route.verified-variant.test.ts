import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from './route';

const quota = vi.hoisted(() => vi.fn(async () => ({ allowed: false })));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: () => ({ valid: true }) }));
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: () => ({}) }));
vi.mock('@/lib/cart/verify-cart-cors-origin', () => ({
  resolveVerifiedCartCorsOrigin: async () => ({
    allowed: true,
    crossOrigin: null,
  }),
}));
vi.mock('@/lib/cart/request-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/cart/request-context')>()),
  cachedCartMerchantLookups: () => ({}),
  resolveCartRequestContext: async () => ({
    ok: true,
    merchant: { id: 'shop' },
    principal: { principalId: 'guest' },
  }),
  checkCartQuota: quota,
}));

const item = {
  productId: '33333333-3333-4333-8333-333333333333',
  variantId: '77777777-7777-4777-8777-777777777777',
};
function submit(extra: Record<string, unknown>) {
  return POST(
    new NextRequest('https://ogabassey.com/api/storefront/cart/commands', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        operationId: 'check-variant',
        expectedVersion: 3,
        command: { type: 'add', item, quantity: 1, ...extra },
      }),
    })
  );
}

beforeEach(() => {
  quota.mockClear();
});

// Stop accepted shapes at quota. The isolated commerce_cart_commands.sql suite
// exercises the actual database command with both matching and foreign SKUs.
it('reaches the quota check with a valid SKU identity and quantity', async () => {
  const res = await submit({});
  expect(res.status).toBe(429);
  expect(quota).toHaveBeenCalledOnce();
});
it.each([
  { verifiedVariant: true },
  { unitPriceMinor: 1 },
  { item: { ...item, verifiedVariant: true } },
  { item: { ...item, price: 1 } },
  { item: { ...item, stock: 999 } },
  { item: { ...item, image: 'https://example.org/stale.jpg' } },
])('rejects client assertions before a shared cart mutation %j', async (extra) => {
  const res = await submit(extra);
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ code: 'invalid_request' });
  expect(quota).not.toHaveBeenCalled();
});
