import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { retrievedProduct } from '@/schemas/jumia/catalog-products.test-fixtures';
import { getProducts } from './catalog';
import { JumiaClient } from './client';
import { sendJumiaRetainedTokenRefresh } from './jumia-retained-transport';

vi.mock('@/env', () => ({
  getJumiaEnvironment: () => 'production',
  getJumiaClientId: () => 'synthetic-client',
}));

const connection = {
  integrationId: 'integration-1',
  merchantId: 'merchant-1',
  shopId: 'shop-1',
  countryCode: 'NG',
  marketplaceKey: 'BC-NG',
  authorizationId: 'grant-1',
  environment: 'production' as const,
};

const shopPage = z.object({ shops: z.array(z.object({ id: z.string() })) });
const validShops = () => Response.json({ shops: [{ id: 'shop-1' }] });
const allow = async () => ({ consume: () => true });

function oauthIntegration() {
  const query = {
    eq: vi.fn().mockReturnThis(),
    single: async () => ({
      data: {
        id: connection.integrationId,
        merchant_id: connection.merchantId,
        shop_id: connection.shopId,
        country_code: connection.countryCode,
        marketplace_key: connection.marketplaceKey,
        access_token: 'synthetic-access-token',
        refresh_token: 'synthetic-refresh-token',
        token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        connection_method: 'oauth',
        jumia_authorization_id: null,
      },
      error: null,
    }),
  };
  return {
    from: vi.fn(() => ({ select: () => query })),
  } as unknown as SupabaseClient;
}

function client(
  ports: NonNullable<
    ConstructorParameters<typeof JumiaClient>[0]['retainedTransport']
  >,
  config: Partial<ConstructorParameters<typeof JumiaClient>[0]> = {}
) {
  return new JumiaClient({
    ...connection,
    accessToken: 'synthetic-access-token',
    refreshToken: 'synthetic-refresh-token',
    clientId: 'synthetic-client',
    tokenExpiresAt: new Date(Date.now() + 3_600_000),
    retainedTransport: ports,
    ...config,
  });
}

beforeEach(() =>
  vi.stubGlobal('fetch', () =>
    Promise.reject(new Error('Unexpected global fetch'))
  )
);
afterEach(() => vi.unstubAllGlobals());

describe('explicit retained Jumia client transport', () => {
  it('prepares the exact wire request before reserving and consumes immediately before its only send', async () => {
    const events: string[] = [];
    const adapters = {
      connection,
      reserveVendorSlot: async () => {
        events.push('reserve');
        return {
          consume() {
            events.push('consume');
            queueMicrotask(() => events.push('microtask'));
            return true;
          },
        };
      },
      sendVendorAttempt: vi.fn(async (_url: string, _init: RequestInit) => {
        events.push('send');
        return Response.json({ feedId: 'accepted-feed' });
      }),
    };
    const output = await client(adapters).request(
      'POST',
      '/feeds/products/create',
      z.object({ feedId: z.string() }),
      {
        toJSON() {
          events.push('prepare');
          return { shopId: 'shop-1', products: [{ sellerSku: 'one' }] };
        },
      }
    );
    expect(output).toEqual({ feedId: 'accepted-feed' });
    expect(events).toEqual([
      'prepare',
      'reserve',
      'consume',
      'send',
      'microtask',
    ]);
    expect(adapters.sendVendorAttempt).toHaveBeenCalledExactlyOnceWith(
      'https://vendor-api.jumia.com/feeds/products/create',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        headers: expect.objectContaining({
          Authorization: 'Bearer synthetic-access-token',
        }),
        body: '{"shopId":"shop-1","products":[{"sellerSku":"one"}]}',
      })
    );
  });

  it('denies the fifth attempt across independently constructed clients without returning an empty page', async () => {
    const shopId = retrievedProduct.shop.id;
    const path =
      '/catalog/products?token=next%2Fpage&shopId=a8b5534b-277b-449c-97b7-c00979dd9c3a&sellerSku=sku%2Bspecial';
    const page = {
      products: [retrievedProduct],
      nextToken: null,
      isLastPage: true,
    };
    let reservations = 0;
    let attempts = 0;
    const fallback = vi.fn(() => {
      throw new Error('legacy fetch');
    });
    vi.stubGlobal('fetch', fallback);
    const makeClient = (index: number) => {
      const scope = {
        ...connection,
        shopId,
        merchantId: `merchant-${index}`,
        integrationId: `integration-${index}`,
        authorizationId: `grant-${index}`,
      };
      return client(
        {
          connection: scope,
          reserveVendorSlot: async () => {
            if (++reservations > 4) return null;
            let used = false;
            return {
              consume: () => {
                if (used) return false;
                used = true;
                return true;
              },
            };
          },
          sendVendorAttempt: async (url) => {
            expect(url).toBe(`https://vendor-api.jumia.com${path}`);
            attempts++;
            return Response.json(page);
          },
        },
        scope
      );
    };
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) =>
        getProducts(makeClient(i), {
          shopId,
          sellerSku: 'sku+special',
          nextToken: 'next/page',
        })
      )
    );
    expect(results.slice(0, 4)).toEqual(
      Array.from({ length: 4 }, () => ({
        status: 'fulfilled',
        value: page,
      }))
    );
    expect(results[4]).toMatchObject({
      status: 'rejected',
      reason: { phase: 'not-sent', reason: 'admission' },
    });
    expect(attempts).toBe(4);
    expect(fallback).not.toHaveBeenCalled();
  });

  it.each([
    ['/token', 'POST'],
    ['https://vendor-api.jumia.com/shops', 'GET'],
    ['//vendor-api.jumia.com/shops', 'GET'],
    ['/\\vendor-api.jumia.com/shops', 'GET'],
    ['/a/../shops', 'GET'],
    ['/shops#hidden', 'GET'],
    ['/catalog/attribute-sets/%2e%2e', 'GET'],
    ['/feeds/%252fsecret', 'GET'],
    ['/feeds/unexpected/nested', 'GET'],
    ['/feeds/products/create', 'GET'],
    ['/orders/cancel', 'POST'],
    ['/orders?next=https://elsewhere.invalid', 'GET'],
    ['/catalog/products?shopId=shop-2', 'GET'],
    ['/catalog/products?shopId=shop-1&shopId=shop-2', 'GET'],
  ] as const)('does not send unsupported target %s (method %s)', async (path, method) => {
    const reserveVendorSlot = vi.fn(allow);
    const sendVendorAttempt = vi.fn(async () => validShops());
    await expect(
      client({ connection, reserveVendorSlot, sendVendorAttempt }).request(
        method,
        path,
        shopPage,
        method === 'GET' ? undefined : { shopId: 'shop-1' }
      )
    ).rejects.toMatchObject({ phase: 'not-sent', reason: 'input' });
    expect(reserveVendorSlot).not.toHaveBeenCalled();
    expect(sendVendorAttempt).not.toHaveBeenCalled();
  });

  it('rejects a transport authorized for another environment or grant', () => {
    const ports = {
      connection,
      reserveVendorSlot: allow,
      sendVendorAttempt: async () => validShops(),
    };
    expect(() => client(ports, { environment: 'staging' })).toThrow(
      expect.objectContaining({ phase: 'not-sent', reason: 'binding' })
    );
    expect(() => client(ports, { authorizationId: 'replaced-grant' })).toThrow(
      expect.objectContaining({ phase: 'not-sent', reason: 'binding' })
    );
  });

  it.each([
    undefined,
    'production',
  ] as const)('does not let a staging transport choose the factory environment (explicit: %s)', async (environment) => {
    const reserveVendorSlot = vi.fn(allow);
    const sendVendorAttempt = vi.fn(async (url: string) =>
      Response.json({ url })
    );
    const options = {
      environment,
      retainedTransport: {
        connection: {
          ...connection,
          authorizationId: undefined,
          environment: 'staging' as const,
        },
        reserveVendorSlot,
        sendVendorAttempt,
      },
    } as Parameters<typeof JumiaClient.forIntegration>[3];
    await expect(
      JumiaClient.forIntegration(
        oauthIntegration(),
        connection.merchantId,
        connection.integrationId,
        options
      ).then((instance) => instance.request('GET', '/shops'))
    ).rejects.toMatchObject({ phase: 'not-sent', reason: 'binding' });
    expect(reserveVendorSlot).not.toHaveBeenCalled();
    expect(sendVendorAttempt).not.toHaveBeenCalled();
  });

  it.each([
    ['production', 'https://vendor-api.jumia.com/shops'],
    ['staging', 'https://vendor-api-staging.jumia.com/shops'],
  ] as const)('dispatches through the actual factory when the trusted %s environment matches', async (environment, expectedUrl) => {
    const reserveVendorSlot = vi.fn(allow);
    const sendVendorAttempt = vi.fn(async (url: string) =>
      Response.json({ url })
    );
    const instance = await JumiaClient.forIntegration(
      oauthIntegration(),
      connection.merchantId,
      connection.integrationId,
      {
        environment,
        retainedTransport: {
          connection: {
            ...connection,
            authorizationId: undefined,
            environment,
          },
          reserveVendorSlot,
          sendVendorAttempt,
        },
      }
    );
    await expect(instance.request('GET', '/shops')).resolves.toEqual({
      url: expectedUrl,
    });
    expect(reserveVendorSlot).toHaveBeenCalledOnce();
    expect(sendVendorAttempt).toHaveBeenCalledOnce();
  });

  it('requires an explicit environment on the opt-in constructor as well', () => {
    const ports = {
      connection,
      reserveVendorSlot: allow,
      sendVendorAttempt: async () => validShops(),
    };
    expect(() => client(ports, { environment: undefined })).toThrow(
      expect.objectContaining({ phase: 'not-sent', reason: 'binding' })
    );
  });

  it.each([
    'already-aborted',
    'abort-while-reserving',
    'abort-while-consuming',
    'permit-expired',
    'quota-unavailable',
  ] as const)('does not send when %s', async (state) => {
    const abort = new AbortController();
    if (state === 'already-aborted') abort.abort();
    let now = 100;
    const expiresAt = now + 5;
    const consume = vi.fn(() => {
      if (state === 'abort-while-consuming') abort.abort();
      return now < expiresAt;
    });
    const reserveVendorSlot = vi.fn(async () => {
      if (state === 'abort-while-reserving') abort.abort();
      if (state === 'quota-unavailable')
        throw new Error('private quota details');
      if (state === 'permit-expired') now += 5;
      return { consume };
    });
    const sendVendorAttempt = vi.fn(async () => validShops());
    const instance = client({
      connection,
      signal: abort.signal,
      reserveVendorSlot,
      sendVendorAttempt,
    });
    await expect(
      instance.request('GET', '/shops', shopPage)
    ).rejects.toMatchObject({
      phase: 'not-sent',
      reason: state.includes('abort') ? 'cancelled' : 'admission',
    });
    expect(reserveVendorSlot).toHaveBeenCalledTimes(
      state === 'already-aborted' ? 0 : 1
    );
    expect(consume).toHaveBeenCalledTimes(
      state === 'permit-expired' || state === 'abort-while-consuming' ? 1 : 0
    );
    expect(sendVendorAttempt).not.toHaveBeenCalled();
  });

  it('treats cancellation after invocation as uncertain rather than definitely unsent', async () => {
    const abort = new AbortController();
    const reserveVendorSlot = vi.fn(allow);
    const sendVendorAttempt = vi.fn(async () => {
      abort.abort();
      return validShops();
    });
    await expect(
      client({
        connection,
        signal: abort.signal,
        reserveVendorSlot,
        sendVendorAttempt,
      }).request('GET', '/shops', shopPage)
    ).rejects.toMatchObject({ phase: 'attempted', reason: 'cancelled' });
    expect(reserveVendorSlot).toHaveBeenCalledOnce();
    expect(sendVendorAttempt).toHaveBeenCalledOnce();
  });

  it('does not retry even a GET after a 401; the provider status is separate from the local status', async () => {
    const reserveVendorSlot = vi.fn(allow);
    const sendVendorAttempt = vi.fn(
      async () => new Response(null, { status: 401 })
    );
    await expect(
      client({ connection, reserveVendorSlot, sendVendorAttempt }).request(
        'GET',
        '/shops',
        shopPage
      )
    ).rejects.toMatchObject({
      phase: 'attempted',
      reason: 'upstream',
      status: 502,
      upstreamStatus: 401,
    });
    expect(reserveVendorSlot).toHaveBeenCalledOnce();
    expect(sendVendorAttempt).toHaveBeenCalledOnce();
  });

  it.each([
    [
      'transport',
      async () => {
        throw new Error('secret transport error');
      },
    ],
    [
      'upstream',
      async () =>
        Response.json({ secret: 'private response' }, { status: 401 }),
    ],
    [
      'upstream',
      async () => Response.redirect('https://somewhere.invalid/secret'),
    ],
    ['malformed', async () => new Response('private malformed response')],
    ['malformed', async () => Response.json({ unexpected: [] })],
  ] as const)('reports an attempted %s failure without replay, empty success or credential leakage', async (reason, send) => {
    const reserveVendorSlot = vi.fn(allow);
    const sendVendorAttempt = vi.fn(send);
    const fallback = vi.fn(() => {
      throw new Error('legacy fetch');
    });
    vi.stubGlobal('fetch', fallback);
    const result = await client({
      connection,
      reserveVendorSlot,
      sendVendorAttempt,
    })
      .request('POST', '/feeds/products/create', shopPage, { shopId: 'shop-1' })
      .catch((failure: unknown) => failure);
    expect(result).toMatchObject({ phase: 'attempted', reason });
    expect(String(result)).not.toMatch(/private|secret/);
    expect(reserveVendorSlot).toHaveBeenCalledTimes(1);
    expect(sendVendorAttempt).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
  });

  it('holds stale-token access and explicit refresh without switching to legacy or reserving', async () => {
    const fallback = vi.fn(() => {
      throw new Error('legacy fetch');
    });
    vi.stubGlobal('fetch', fallback);
    const reserveVendorSlot = vi.fn(allow);
    const sendVendorAttempt = vi.fn(async () => validShops());
    const instance = client(
      { connection, reserveVendorSlot, sendVendorAttempt },
      { tokenExpiresAt: new Date(0) }
    );
    await expect(
      instance.request('GET', '/shops', shopPage)
    ).rejects.toMatchObject({ phase: 'not-sent', reason: 'credential' });
    await expect(instance.getValidToken()).rejects.toMatchObject({
      phase: 'not-sent',
      reason: 'credential',
    });
    await expect(instance.refreshAccessToken()).rejects.toMatchObject({
      phase: 'not-sent',
      reason: 'credential',
    });
    expect(reserveVendorSlot).not.toHaveBeenCalled();
    expect(sendVendorAttempt).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe('fixed auth-only Jumia token exchange', () => {
  it('sends only one form POST to the fixed staging /token with no redirect', async () => {
    const send = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ access_token: 'synthetic-rotated-access' })
    );
    const response = await sendJumiaRetainedTokenRefresh(
      { ...connection, environment: 'staging' },
      {
        clientId: 'synthetic-client',
        refreshToken: 'synthetic+refresh',
        signal: new AbortController().signal,
      },
      send
    );
    expect(await response.json()).toEqual({
      access_token: 'synthetic-rotated-access',
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      'https://vendor-api-staging.jumia.com/token',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=refresh_token&client_id=synthetic-client&refresh_token=synthetic%2Brefresh',
      })
    );
  });

  it('classifies an auth redirect as already attempted and never follows or retries it', async () => {
    const send = vi.fn(async () =>
      Response.redirect('https://vendor-api.jumia.com/shops', 307)
    );
    await expect(
      sendJumiaRetainedTokenRefresh(
        connection,
        {
          clientId: 'synthetic-client',
          refreshToken: 'synthetic-refresh',
          signal: new AbortController().signal,
        },
        send
      )
    ).rejects.toMatchObject({ phase: 'attempted', reason: 'upstream' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not invoke the auth sender after cancellation', async () => {
    const abort = new AbortController();
    const send = vi.fn(async () =>
      Response.json({ access_token: 'synthetic-rotated-access' })
    );
    abort.abort();
    await expect(
      sendJumiaRetainedTokenRefresh(
        connection,
        {
          clientId: 'synthetic-client',
          refreshToken: 'synthetic-refresh',
          signal: abort.signal,
        },
        send
      )
    ).rejects.toMatchObject({ phase: 'not-sent', reason: 'cancelled' });
    expect(send).not.toHaveBeenCalled();
  });
});
