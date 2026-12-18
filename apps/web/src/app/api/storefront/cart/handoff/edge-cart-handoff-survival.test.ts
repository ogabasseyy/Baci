import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetCartMerchantLookupCacheForTesting } from '@/lib/cart/merchant-lookup-cache';
import { __resetCartQuotaStoreForTesting } from '@/lib/cart/request-context';
import { verifyCartSessionProof } from '@/lib/cart/session-proof';
import { getCustomDomainForSlug } from '@/lib/domain-cache-simple';
import { runSubdomainRouting } from '@/lib/proxy/subdomain-routing';
import {
  OPTIONS as optionsBootstrap,
  POST as postBootstrap,
} from '../bootstrap/route';
import { POST as postCheckout } from '../checkout/route';
import { POST as postCommands } from '../commands/route';
import { POST as postCart } from '../route';
import {
  CART_ID,
  CLIENT_CREDENTIAL,
  createStatefulSurvivalRpcClient,
  extractCookieValue,
  jsonNextRequest,
  MERCHANT_ID,
  PRODUCT_ID,
  resetSurvivalStore,
  TEST_SECRET,
  VARIANT_ID,
} from './edge-cart-handoff-survival.test-support';
import { POST as postRedeem } from './redeem/route';
import { GET as getHandoffPreview, POST as postHandoffIssue } from './route';

vi.mock('@/lib/domain-cache-simple', () => ({
  getCustomDomainForSlug: vi.fn(async () => 'ogabassey.com'),
}));
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => createStatefulSurvivalRpcClient(),
}));
vi.mock('@/lib/cart/scoped-client', () => ({
  createCartPreviewClient: () => createStatefulSurvivalRpcClient(),
  createCartScopedClient: () => createStatefulSurvivalRpcClient(),
}));
vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: async () => null,
}));
vi.mock('@/lib/redis', () => ({
  getRedis: () => ({
    createScript: () => ({
      eval: async () => [1, 3_600_000],
    }),
  }),
}));

const savedSecret = process.env.CART_SESSION_SECRET;

describe('End-to-end edge cart -> trusted usebaci.com /cart#handoff -> /checkout survival', () => {
  beforeEach(() => {
    resetSurvivalStore();
    __resetCartQuotaStoreForTesting();
    __resetCartMerchantLookupCacheForTesting();
    process.env.CART_SESSION_SECRET = TEST_SECRET;
  });

  afterEach(() => {
    __resetCartQuotaStoreForTesting();
    __resetCartMerchantLookupCacheForTesting();
    if (savedSecret === undefined) {
      delete process.env.CART_SESSION_SECRET;
    } else {
      process.env.CART_SESSION_SECRET = savedSecret;
    }
  });

  it('preserves exact item, variant, options, and quantity from ogabassey.mybaci.store through ogabassey.usebaci.com/cart#handoff into /checkout', async () => {
    const edgeOrigin = 'https://ogabassey.mybaci.store';
    const edgeHeaders = {
      host: 'api.usebaci.com',
      origin: edgeOrigin,
      'x-baci-client-credential': CLIENT_CREDENTIAL,
    };

    const preflight = await optionsBootstrap(
      jsonNextRequest(
        'https://api.usebaci.com/api/storefront/cart/bootstrap',
        {
          'access-control-request-headers':
            'content-type, x-baci-client-credential',
          'access-control-request-method': 'POST',
          host: 'api.usebaci.com',
          origin: edgeOrigin,
        },
        undefined,
        'OPTIONS'
      )
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(
      edgeOrigin
    );
    expect(
      preflight.headers.get('Access-Control-Allow-Credentials')
    ).toBeNull();

    const bootstrapRes = await postBootstrap(
      jsonNextRequest(
        'https://api.usebaci.com/api/storefront/cart/bootstrap',
        edgeHeaders,
        { merchantSlug: 'ogabassey' }
      )
    );
    expect(bootstrapRes.status).toBe(201);
    expect(bootstrapRes.headers.get('set-cookie')).toBeNull();
    const { proof: bootstrapProof } = (await bootstrapRes.json()) as {
      proof: string;
    };
    expect(bootstrapProof).toMatch(/^cp1\./);

    const createRes = await postCart(
      jsonNextRequest(
        'https://api.usebaci.com/api/storefront/cart',
        { ...edgeHeaders, authorization: `Bearer ${bootstrapProof}` },
        {
          currency: 'NGN',
          lines: [
            {
              item: {
                condition: 'new',
                options: { Color: 'Natural Titanium', Storage: '256GB' },
                productId: PRODUCT_ID,
                variantId: VARIANT_ID,
              },
              quantity: 2,
            },
          ],
          operationId: 'op-create-1',
        }
      )
    );
    expect(createRes.status).toBe(201);
    expect(createRes.headers.get('set-cookie')).toBeNull();
    const createBody = (await createRes.json()) as {
      cart: { lines: Array<{ id: string }> };
      proof: string;
    };
    const createdLineId = createBody.cart.lines[0]?.id ?? '';
    expect(createdLineId).toBeTruthy();

    const commandRes = await postCommands(
      jsonNextRequest(
        'https://api.usebaci.com/api/storefront/cart/commands',
        { ...edgeHeaders, authorization: `Bearer ${createBody.proof}` },
        {
          command: {
            lineId: createdLineId,
            quantity: 4,
            type: 'set_quantity',
          },
          expectedVersion: 1,
          operationId: 'op-qty-4',
        }
      )
    );
    expect(commandRes.status).toBe(200);
    const { proof: sessionProof } = (await commandRes.json()) as {
      proof: string;
    };

    const handoffRes = await postHandoffIssue(
      jsonNextRequest(
        'https://api.usebaci.com/api/storefront/cart/handoff',
        { ...edgeHeaders, authorization: `Bearer ${sessionProof}` },
        { destination: { type: 'web' }, operationId: 'op-handoff-1' }
      )
    );
    expect(handoffRes.status).toBe(201);
    const handoffBody = (await handoffRes.json()) as {
      continueUrl: string;
      handoffId: string;
    };
    const continueParsed = new URL(handoffBody.continueUrl);
    expect(continueParsed.origin).toBe('https://ogabassey.usebaci.com');
    expect(continueParsed.pathname).toBe('/cart');
    vi.mocked(getCustomDomainForSlug).mockResolvedValue('ogabassey.com');
    for (const navPath of [continueParsed.pathname, '/checkout']) {
      const navRoute = await runSubdomainRouting(
        new NextRequest(`${continueParsed.origin}${navPath}`),
        navPath,
        continueParsed.hostname,
        'Mozilla/5.0',
        'ogabassey'
      );
      expect(navRoute?.status).not.toBe(301);
      expect(navRoute?.headers.get('location')).toBeNull();
    }
    const hashParams = new URLSearchParams(continueParsed.hash.slice(1));
    const handoffToken = hashParams.get('handoff') ?? '';
    const handoffId = hashParams.get('hid') ?? '';
    expect(handoffId).toBe(handoffBody.handoffId);

    const previewRes = await getHandoffPreview(
      jsonNextRequest(
        `https://ogabassey.usebaci.com/api/storefront/cart/handoff?handoff_id=${handoffId}`,
        { host: 'ogabassey.usebaci.com', 'x-handoff-token': handoffToken },
        undefined,
        'GET'
      )
    );
    expect(previewRes.status).toBe(200);

    const trustedWebHeaders = {
      host: 'ogabassey.usebaci.com',
      origin: 'https://ogabassey.usebaci.com',
      'x-csrf-token': 'csrf-dest-1',
      'x-merchant-slug': 'ogabassey',
    };
    const destBootstrapRes = await postBootstrap(
      jsonNextRequest(
        'https://ogabassey.usebaci.com/api/storefront/cart/bootstrap',
        { ...trustedWebHeaders, cookie: 'csrf-token=csrf-dest-1' },
        {}
      )
    );
    expect(destBootstrapRes.status).toBe(201);
    const cookieName = `baci-cart-${MERCHANT_ID}`;
    const destBootstrapCookie = extractCookieValue(
      destBootstrapRes.headers.get('set-cookie'),
      cookieName
    );

    const redeemRes = await postRedeem(
      jsonNextRequest(
        'https://ogabassey.usebaci.com/api/storefront/cart/handoff/redeem',
        {
          ...trustedWebHeaders,
          cookie: `csrf-token=csrf-dest-1; ${cookieName}=${destBootstrapCookie}`,
        },
        {
          attemptId: 'attempt-redeem-1',
          choice: 'connect',
          expectedIncomingVersion: 2,
          handoffId,
          token: handoffToken,
        }
      )
    );
    expect(redeemRes.status).toBe(200);
    const destSessionCookie = extractCookieValue(
      redeemRes.headers.get('set-cookie'),
      cookieName
    );
    expect(
      verifyCartSessionProof(destSessionCookie, {
        environment: 'test',
        secret: TEST_SECRET,
      }).ok
    ).toBe(true);

    const secondRedeemRes = await postRedeem(
      jsonNextRequest(
        'https://ogabassey.usebaci.com/api/storefront/cart/handoff/redeem',
        {
          ...trustedWebHeaders,
          cookie: `csrf-token=csrf-dest-1; ${cookieName}=${destBootstrapCookie}`,
        },
        {
          attemptId: 'attempt-redeem-2',
          choice: 'connect',
          expectedIncomingVersion: 2,
          handoffId,
          token: handoffToken,
        }
      )
    );
    expect(secondRedeemRes.status).toBe(404);

    const checkoutRes = await postCheckout(
      jsonNextRequest(
        'https://ogabassey.usebaci.com/api/storefront/cart/checkout',
        {
          ...trustedWebHeaders,
          cookie: `csrf-token=csrf-dest-1; ${cookieName}=${destSessionCookie}`,
        },
        {
          cartId: CART_ID,
          expectedVersion: 2,
          operationId: 'op-checkout-1',
        }
      )
    );
    expect(checkoutRes.status).toBe(200);
    const checkoutBody = await checkoutRes.json();
    expect(checkoutBody.snapshot.lines).toHaveLength(1);
    expect(checkoutBody.snapshot.lines[0]).toMatchObject({
      condition: 'new',
      options: { Color: 'Natural Titanium', Storage: '256GB' },
      productId: PRODUCT_ID,
      quantity: 4,
      variantId: VARIANT_ID,
    });
  });
});
