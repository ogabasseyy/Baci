import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as JumiaClientModule from '@/lib/jumia/client';
import type { RetainedJumiaWebOptions } from '@/lib/jumia/create-retained-jumia-web-transport';
import type * as JumiaPriceFeed from '@/lib/jumia/feeds-price';
import type * as JumiaStatusFeed from '@/lib/jumia/feeds-status';
import type * as ProductUpdateFeeds from './jumia-product-update-feeds';
import { updateRouteTestHarness as harness } from './route.test-support';

const activeBusinessClient = {
  name: 'Nigeria',
  code: 'NG',
  countryCode: 'NG',
  shortCode: 'NG',
  status: 'active',
};

async function bindOAuthFixture({
  quota = 4,
  shopId = 'shop-1',
  businessClients = [activeBusinessClient],
}: {
  quota?: number;
  shopId?: string;
  businessClients?: (typeof activeBusinessClient)[];
} = {}) {
  const [{ JumiaClient }, { updatePrice }, { updateStatus }, pushFeeds] =
    await Promise.all([
      vi.importActual<typeof JumiaClientModule>('@/lib/jumia/client'),
      vi.importActual<typeof JumiaPriceFeed>('@/lib/jumia/feeds-price'),
      vi.importActual<typeof JumiaStatusFeed>('@/lib/jumia/feeds-status'),
      vi.importActual<typeof ProductUpdateFeeds>(
        './jumia-product-update-feeds'
      ),
    ]);
  const client = new JumiaClient({
    environment: 'staging',
    merchantId: harness.ids.MERCHANT_ID,
    integrationId: harness.ids.INTEGRATION_ID,
    shopId: 'shop-1',
    marketplaceKey: 'oauth',
    countryCode: 'NG',
    clientId: 'synthetic-client',
    accessToken: 'synthetic-access-token',
    refreshToken: '',
    tokenExpiresAt: new Date(Date.now() + 60_000),
  });
  const controller = new AbortController();
  const request = new NextRequest(
    harness.makeRequest({
      productId: harness.ids.PRODUCT_ID,
      integrationId: harness.ids.INTEGRATION_ID,
      overrides: { is_active: false, jumia_price: 1900 },
    }),
    { signal: controller.signal }
  );
  const consumed: number[] = [];
  let reservations = 0;
  const reserve: RetainedJumiaWebOptions['reserve'] = async ({ signal }) => {
    const slot = ++reservations;
    expect(signal.aborted).toBe(false);
    if (slot > quota) return null;
    let used = false;
    return {
      consume: () => {
        if (used) return false;
        used = true;
        consumed.push(slot);
        return true;
      },
    };
  };
  const attempts: string[] = [];
  const send: RetainedJumiaWebOptions['send'] = async (url, init) => {
    const target = new URL(url);
    expect(target.origin).toBe('https://vendor-api-staging.jumia.com');
    expect(target.search).toBe('');
    expect(init.signal?.aborted).toBe(false);
    expect(init.redirect).toBe('error');
    expect(consumed).toHaveLength(attempts.length + 1);
    const operation = `${init.method} ${target.pathname}`;
    attempts.push(operation);
    if (operation === 'GET /shops') {
      expect(init.body).toBeUndefined();
      return Response.json({
        shops: [
          {
            id: shopId,
            name: 'Synthetic shop',
            email: 'shop@example.test',
            businessClients,
          },
        ],
      });
    }
    expect(typeof init.body).toBe('string');
    if (operation === 'POST /feeds/products/status') {
      expect(JSON.parse(String(init.body))).toEqual({
        products: [{ sellerSku: 'SKU-1', id: 'JUMIA-1', status: 'inactive' }],
      });
      return Response.json({ feedId: 'status-accepted' }, { status: 202 });
    }
    if (operation === 'POST /feeds/products/price') {
      expect(JSON.parse(String(init.body))).toEqual({
        products: [
          {
            sellerSku: 'SKU-1',
            id: 'JUMIA-1',
            price: { value: 1900, currency: 'NGN' },
          },
        ],
      });
      return Response.json({ feedId: 'price-accepted' }, { status: 202 });
    }
    throw new Error('Unexpected provider operation in synthetic fixture');
  };
  harness.mocks.forIntegration.mockResolvedValue(client);
  harness.mocks.bind.mockImplementationOnce((candidate, scope, signal) => {
    expect(candidate).toBe(client);
    expect(scope).toBe('product-update');
    expect(signal).toBe(request.signal);
    client.bindRetainedWebTransport({
      scope: 'product-update',
      environment: 'staging',
      signal: request.signal,
      reserve,
      send,
    });
    return true;
  });
  harness.mocks.pushStatusUpdates.mockImplementation(
    pushFeeds.pushStatusUpdates
  );
  harness.mocks.pushPriceUpdates.mockImplementation(pushFeeds.pushPriceUpdates);
  harness.mocks.updateStatus.mockImplementation(updateStatus);
  harness.mocks.updatePrice.mockImplementation(updatePrice);
  vi.mocked(harness.loadCurrency).mockResolvedValue({
    ok: true,
    currency: 'NGN',
  });
  harness.mocks.mappingUpdate.mockResolvedValueOnce({ error: null, count: 1 });

  return {
    post: () => harness.post(request),
    abort: () => controller.abort(),
    changeDestination: () =>
      Object.defineProperty(client, 'shopId', { value: 'another-shop' }),
    witness: () => ({ attempts, reservations, consumed }),
  };
}

describe('combined retained OAuth product update', () => {
  beforeEach(() => {
    harness.reset();
  });

  it('uses three distinct permits for one scope read and both feeds under a four-slot quota', async () => {
    const f = await bindOAuthFixture();
    const response = await f.post();

    expect(f.witness()).toEqual({
      attempts: [
        'GET /shops',
        'POST /feeds/products/status',
        'POST /feeds/products/price',
      ],
      reservations: 3,
      consumed: [1, 2, 3],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      feedIds: ['status-accepted', 'price-accepted'],
    });
    expect(harness.mocks.mappingUpdate).toHaveBeenCalledBefore(
      harness.mocks.updatePrice
    );
    expect(harness.mocks.rpc).toHaveBeenCalledOnce();
  });

  it('preserves the status acknowledgment after the price permit is denied', async () => {
    const f = await bindOAuthFixture({ quota: 2 });
    const response = await f.post();

    expect(f.witness()).toEqual({
      attempts: ['GET /shops', 'POST /feeds/products/status'],
      reservations: 3,
      consumed: [1, 2],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: false,
      feedIds: ['status-accepted'],
      errors: [expect.stringContaining('Price update was not sent')],
    });
    expect(harness.mocks.mappingUpdate).toHaveBeenCalledOnce();
    expect(harness.mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    'abort',
    'destination change',
    'retained deadline',
  ] as const)('preserves the status acknowledgment without reserving for price after %s', async (stop) => {
    const f = await bindOAuthFixture();
    const clock = vi.spyOn(performance, 'now');
    harness.mocks.mappingUpdate.mockReset().mockImplementationOnce(async () => {
      if (stop === 'abort') f.abort();
      else if (stop === 'destination change') f.changeDestination();
      else clock.mockReturnValue(performance.now() + 31_000);
      return { error: null, count: 1 };
    });
    try {
      const response = await f.post();

      expect(f.witness()).toEqual({
        attempts: ['GET /shops', 'POST /feeds/products/status'],
        reservations: 2,
        consumed: [1, 2],
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        success: false,
        feedIds: ['status-accepted'],
        errors: [expect.stringContaining('Price update')],
      });
      expect(harness.mocks.rpc).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    { shopId: 'another-shop' },
    {
      businessClients: [
        activeBusinessClient,
        { ...activeBusinessClient, code: 'GH', countryCode: 'GH' },
      ],
    },
  ])('does not submit or persist without exact single-marketplace proof (%#)', async (options) => {
    const f = await bindOAuthFixture(options);
    const response = await f.post();

    expect(f.witness()).toEqual({
      attempts: ['GET /shops'],
      reservations: 1,
      consumed: [1],
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      success: false,
      feedIds: [],
    });
    expect(harness.mocks.mappingUpdate).not.toHaveBeenCalled();
    expect(harness.mocks.rpc).not.toHaveBeenCalled();
  });
});
