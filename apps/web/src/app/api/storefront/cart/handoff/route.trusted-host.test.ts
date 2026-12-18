import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  issue: vi.fn(),
  quota: vi.fn(),
  resolveContext: vi.fn(),
  verifyCors: vi.fn(),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: vi.fn(async () => ({ valid: true })),
}));
vi.mock('@/lib/cart/cart-runtime-env', () => ({
  getCartProofEnvironment: () => 'test',
}));
vi.mock('@/lib/cart/scoped-client', () => ({
  createCartScopedClient: vi.fn(() => ({})),
}));
vi.mock('@/lib/cart/verify-cart-cors-origin', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '@/lib/cart/verify-cart-cors-origin'
  );
  return {
    ...actual,
    resolveVerifiedCartCorsOrigin: mocks.verifyCors,
  };
});
vi.mock('@/lib/cart/handoff', async () => {
  const actual =
    await vi.importActual<Record<string, unknown>>('@/lib/cart/handoff');
  return {
    ...actual,
    issueCartHandoff: mocks.issue,
  };
});
vi.mock('@/lib/cart/request-context', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '@/lib/cart/request-context'
  );
  return {
    ...actual,
    checkCartQuota: mocks.quota,
    resolveCartRequestContext: mocks.resolveContext,
  };
});
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: vi.fn(() => ({})) }));

import { POST } from './route';

describe('POST /api/storefront/cart/handoff trusted-host forcing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.quota.mockResolvedValue({ allowed: true });
    mocks.verifyCors.mockResolvedValue({ allowed: true, crossOrigin: null });
    mocks.resolveContext.mockResolvedValue({
      merchant: {
        customDomain: 'ogabassey.com',
        edgeStorefrontEnabled: true,
        id: '11111111-1111-4111-8111-111111111111',
        slug: 'ogabassey',
      },
      ok: true,
      principal: {
        allowedOperations: [],
        cartId: '22222222-2222-4222-8222-222222222222',
        expiresAt: '2099-01-01T00:00:00Z',
        grantId: '33333333-3333-4333-8333-333333333333',
        merchantId: '11111111-1111-4111-8111-111111111111',
        principalId: 'guest-1',
        scope: 'session',
      },
    });
    mocks.issue.mockResolvedValue({
      continueUrl: 'https://ogabassey.usebaci.com/cart#handoff=tok&hid=1',
      expiresAt: '2099-01-01T00:05:00Z',
      handoffId: '44444444-4444-4444-8444-444444444444',
      ok: true,
    });
  });

  it('forces trusted platform host when Origin is absent on a custom-domain edge merchant', async () => {
    const response = await POST(
      new NextRequest('https://ogabassey.com/api/storefront/cart/handoff', {
        body: JSON.stringify({
          destination: { type: 'web' },
          operationId: 'op-originless-edge',
        }),
        headers: {
          authorization: 'Bearer cp1.payload.signature',
          'content-type': 'application/json',
          host: 'ogabassey.com',
        },
        method: 'POST',
      })
    );
    expect(response.status).toBe(201);
    expect(mocks.issue).toHaveBeenCalledWith(
      expect.objectContaining({
        merchant: expect.objectContaining({
          customDomain: 'ogabassey.com',
          forceTrustedPlatformHost: true,
          slug: 'ogabassey',
        }),
      }),
      expect.anything(),
      expect.anything()
    );
  });

  it('preserves first-party custom-domain checkout only when Origin is explicitly same-origin', async () => {
    const response = await POST(
      new NextRequest('https://ogabassey.com/api/storefront/cart/handoff', {
        body: JSON.stringify({
          destination: { type: 'web' },
          operationId: 'op-same-origin-browser',
        }),
        headers: {
          'content-type': 'application/json',
          host: 'ogabassey.com',
          origin: 'https://ogabassey.com',
        },
        method: 'POST',
      })
    );
    expect(response.status).toBe(201);
    expect(mocks.issue).toHaveBeenCalledWith(
      expect.objectContaining({
        merchant: expect.objectContaining({
          customDomain: 'ogabassey.com',
          forceTrustedPlatformHost: false,
          slug: 'ogabassey',
        }),
      }),
      expect.anything(),
      expect.anything()
    );
  });
});
