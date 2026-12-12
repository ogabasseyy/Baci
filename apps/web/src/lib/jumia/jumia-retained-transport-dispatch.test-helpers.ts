import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { retrievedProduct } from '@/schemas/jumia/catalog-products.test-fixtures';
import type { RetainedTransportTestFixture } from './jumia-retained-transport.test-fixture';

export function registerRetainedDispatchCases({
  JumiaClient,
  getProducts,
  connection,
  shopPage,
  validShops,
  allow,
  oauthIntegration,
  client,
}: RetainedTransportTestFixture) {
  it('prepares the exact wire request before reserving and consumes immediately before its only send', async () => {
    const events: string[] = [];
    const adapters = {
      connection,
      // biome-ignore lint/suspicious/useAwait: Keep the original promise-returning quota mock.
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
      // biome-ignore lint/suspicious/useAwait: Keep the original promise-returning transport mock.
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
          // biome-ignore lint/suspicious/useAwait: Keep the original promise-returning quota mock.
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
          // biome-ignore lint/suspicious/useAwait: Keep the original promise-returning transport mock.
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
}
