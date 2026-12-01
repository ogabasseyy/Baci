import { describe, expect, it, vi } from 'vitest';
import { resolveCartRequestContext } from './request-context';
import type { CartSessionVerification } from './session-proof';
import { CartSessionConfigError } from './session-proof';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';

const OTHER_MERCHANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function merchantRow(overrides: Record<string, unknown> = {}) {
  return {
    business_name: 'Oga Store',
    custom_domain: null,
    id: MERCHANT_ID,
    is_published: true,
    slug: 'ogabassey',
    ...overrides,
  };
}

function rpcClientReturning(rows: unknown, error: unknown = null) {
  return {
    rpc: vi.fn(async () => ({ data: rows, error })),
  };
}

function sessionVerification(
  overrides: Partial<
    Extract<CartSessionVerification, { ok: true }>['session']
  > = {}
): CartSessionVerification {
  return {
    ok: true,
    session: {
      allowedOperations: ['add', 'set_quantity', 'remove', 'clear'],
      cartId: '22222222-2222-4222-8222-222222222222',
      expiresAt: '2026-10-13T04:00:00Z',
      grantId: '33333333-3333-4333-8333-333333333333',
      merchantId: MERCHANT_ID,
      principalId: 'guest-a1',
      ...overrides,
    },
  };
}

function bootstrapVerification(
  overrides: Partial<
    Extract<CartSessionVerification, { ok: true }>['session']
  > = {}
): CartSessionVerification {
  return sessionVerification({
    allowedOperations: [],
    cartId: null,
    grantId: null,
    ...overrides,
  });
}

describe('resolveCartRequestContext', () => {
  function merchantDeps() {
    return {
      resolveAlias: async () => null,
      rootDomain: 'usebaci.com',
      rpcClient: rpcClientReturning([merchantRow()]),
    };
  }

  it('builds merchant plus principal from a trusted host and cookie', async () => {
    const request = new Request('https://ogabassey.usebaci.com/api/x', {
      headers: {
        cookie:
          'baci-cart-11111111-1111-4111-8111-111111111111=cp1.proof.signature',
        'x-merchant-slug': 'ogabassey',
      },
    });

    const result = await resolveCartRequestContext(request, {
      merchant: merchantDeps(),
      requireScope: 'session',
      verify: async () => sessionVerification(),
      wrongScopeError: 'not_found',
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.merchant).toEqual({
        customDomain: null,
        id: MERCHANT_ID,
        slug: 'ogabassey',
      });
      expect(result.principal.scope).toBe('session');
    }
  });

  it('rejects a proof bound to a different merchant than the host', async () => {
    const request = new Request('https://ogabassey.usebaci.com/api/x', {
      headers: {
        cookie:
          'baci-cart-11111111-1111-4111-8111-111111111111=cp1.proof.signature',
        'x-merchant-slug': 'ogabassey',
      },
    });

    const result = await resolveCartRequestContext(request, {
      merchant: merchantDeps(),
      requireScope: 'session',
      verify: async () =>
        sessionVerification({ merchantId: OTHER_MERCHANT_ID }),
      wrongScopeError: 'not_found',
    });

    expect(result).toEqual({
      error: 'merchant_mismatch',
      merchant: {
        customDomain: null,
        id: '11111111-1111-4111-8111-111111111111',
        slug: 'ogabassey',
      },
      ok: false,
    });
  });

  it('reports expired proofs distinctly from missing ones', async () => {
    const request = new Request('https://ogabassey.usebaci.com/api/x', {
      headers: {
        cookie:
          'baci-cart-11111111-1111-4111-8111-111111111111=cp1.stale.signature',
        'x-merchant-slug': 'ogabassey',
      },
    });

    const result = await resolveCartRequestContext(request, {
      merchant: merchantDeps(),
      requireScope: 'session',
      verify: async () => ({ error: 'expired_proof', ok: false }),
      wrongScopeError: 'not_found',
    });

    expect(result).toEqual({
      error: 'expired_proof',
      merchant: {
        customDomain: null,
        id: '11111111-1111-4111-8111-111111111111',
        slug: 'ogabassey',
      },
      ok: false,
    });
  });

  it('applies the route scope rule when a bootstrap proof reaches a session route', async () => {
    const request = new Request('https://ogabassey.usebaci.com/api/x', {
      headers: {
        cookie:
          'baci-cart-11111111-1111-4111-8111-111111111111=cp1.bootstrap.signature',
        'x-merchant-slug': 'ogabassey',
      },
    });

    const result = await resolveCartRequestContext(request, {
      merchant: merchantDeps(),
      requireScope: 'session',
      verify: async () => bootstrapVerification(),
      wrongScopeError: 'not_found',
    });

    expect(result).toEqual({
      error: 'not_found',
      merchant: {
        customDomain: null,
        id: '11111111-1111-4111-8111-111111111111',
        slug: 'ogabassey',
      },
      ok: false,
    });
  });

  it('accepts either scope when a route allows both', async () => {
    const request = new Request('https://ogabassey.usebaci.com/api/x', {
      headers: {
        cookie:
          'baci-cart-11111111-1111-4111-8111-111111111111=cp1.bootstrap.signature',
        'x-merchant-slug': 'ogabassey',
      },
    });

    const bootstrapResult = await resolveCartRequestContext(request, {
      merchant: merchantDeps(),
      requireScope: 'any',
      verify: async () => bootstrapVerification(),
      wrongScopeError: 'not_found',
    });
    expect(bootstrapResult.ok).toBe(true);

    const sessionResult = await resolveCartRequestContext(request, {
      merchant: merchantDeps(),
      requireScope: 'any',
      verify: async () => sessionVerification(),
      wrongScopeError: 'not_found',
    });
    expect(sessionResult.ok).toBe(true);
  });

  it('fails closed when proof configuration is missing', async () => {
    const request = new Request('https://ogabassey.usebaci.com/api/x', {
      headers: {
        cookie:
          'baci-cart-11111111-1111-4111-8111-111111111111=cp1.proof.signature',
        'x-merchant-slug': 'ogabassey',
      },
    });

    const result = await resolveCartRequestContext(request, {
      merchant: merchantDeps(),
      requireScope: 'session',
      verify: async () => {
        throw new CartSessionConfigError();
      },
      wrongScopeError: 'not_found',
    });

    expect(result).toEqual({ error: 'temporarily_unavailable', ok: false });
  });
});
