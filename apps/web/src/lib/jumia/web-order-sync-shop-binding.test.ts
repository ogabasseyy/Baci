import { describe, expect, it, vi } from 'vitest';
import { getJumiaOrderQueryFilters } from './order-query-filters';
import { order } from './order-sync.test-helpers';
import { getOrders } from './orders';
import { createJumiaWebOrderSyncTransport } from './web-order-sync-transport';

vi.mock('@/env', () => ({}));

function setup(responseOrders: unknown[]) {
  const sendVendorRead = vi.fn(async (_url: string) =>
    Response.json({ orders: responseOrders, isLastPage: true, nextToken: null })
  );
  const clientFor = createJumiaWebOrderSyncTransport(
    'staging',
    new AbortController().signal,
    {
      reserveVendorSlot: async () => ({ consume: () => true }),
      sendVendorRead,
      prepareOAuthRefresh: async () => {
        throw new Error('Unexpected refresh preparation');
      },
      sendTokenRefresh: async () => {
        throw new Error('Unexpected refresh dispatch');
      },
    }
  );
  return {
    sendVendorRead,
    clientFor: (shopId: string) =>
      clientFor({
        scope: {
          merchantId: 'synthetic-merchant',
          integrationId: 'synthetic-integration',
          shopId,
          countryCode: 'NG',
          marketplaceKey: 'oauth',
          authorizationId: null,
          environment: 'staging',
        },
        version: 'synthetic-v1',
        accessToken: 'synthetic-access',
        tokenExpiresAt: Date.now() + 86_400_000,
      }),
  };
}

describe('Web Jumia order listing shop binding', () => {
  it('rejects a filtered page containing a contradictory order even when another order matches', async () => {
    const foreign = {
      ...order,
      id: 'synthetic-foreign-order',
      shopIds: ['synthetic-foreign-shop'],
    };
    const { clientFor, sendVendorRead } = setup([order, foreign]);

    await expect(
      getOrders(clientFor('shop-1'), { shopId: 'shop-1' })
    ).rejects.toMatchObject({
      status: 502,
      message: 'Jumia API Error (502): Invalid order read response',
    });
    expect(sendVendorRead).toHaveBeenCalledTimes(1);
  });

  it('accepts both a list including the requested shop and an empty shop list', async () => {
    const matchingOrders = [
      { ...order, shopIds: ['synthetic-other-shop', 'shop-1'] },
      { ...order, id: 'synthetic-empty-shop-order', shopIds: [] },
    ];
    const { clientFor, sendVendorRead } = setup(matchingOrders);

    await expect(
      getOrders(clientFor('shop-1'), { shopId: 'shop-1' })
    ).resolves.toMatchObject({ orders: matchingOrders });
    expect(new URL(sendVendorRead.mock.calls[0]?.[0] ?? '').search).toBe(
      '?shopId=shop-1'
    );
  });

  it('preserves schema rejection for an omitted shop list', async () => {
    const { shopIds: _omitted, ...withoutShopIds } = order;
    const { clientFor } = setup([withoutShopIds]);

    await expect(
      getOrders(clientFor('shop-1'), { shopId: 'shop-1' })
    ).rejects.toMatchObject({
      status: 502,
      message: 'Jumia API Error (502): Invalid order read response',
    });
  });

  it('keeps no-filter OAuth fallback compatible with concrete shop IDs', async () => {
    const { clientFor, sendVendorRead } = setup([order]);
    const filters = getJumiaOrderQueryFilters({
      shopId: 'oauth',
      marketplaceKey: 'oauth',
      countryCode: 'NG',
    });

    await expect(getOrders(clientFor('oauth'), filters)).resolves.toMatchObject(
      { orders: [order] }
    );
    expect(new URL(sendVendorRead.mock.calls[0]?.[0] ?? '').search).toBe('');
  });
});
