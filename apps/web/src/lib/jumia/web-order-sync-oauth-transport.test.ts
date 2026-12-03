import { expect, it, vi } from 'vitest';
import { getOrders } from './orders';
import type { JumiaWebOrderSyncTransportPorts } from './web-order-sync-transport';
import { createJumiaWebOrderSyncTransport } from './web-order-sync-transport';

vi.mock('@/env', () => ({}));
function fixture(
  expired = false,
  preparer?: JumiaWebOrderSyncTransportPorts['prepareOAuthRefresh']
) {
  const controller = new AbortController();
  const events: string[] = [];
  const sendVendorRead = vi.fn<typeof fetch>();
  const sendTokenRefresh = vi.fn<typeof fetch>();
  let held = false;
  const releaseBeforeSend = vi.fn(async () => {
    held = false;
  });
  const persistConfirmed = vi.fn(async () => {
    events.push('persisted');
    return 'v2';
  });
  const prepareOAuthRefresh = vi.fn<
    JumiaWebOrderSyncTransportPorts['prepareOAuthRefresh']
  >(
    preparer ??
      (async () => {
        if (held) return null;
        held = true;
        return {
          clientId: 'synthetic-id',
          refreshToken: 'synthetic-refresh',
          releaseBeforeSend,
          persistConfirmed,
        };
      })
  );
  const client = createJumiaWebOrderSyncTransport(
    'staging',
    controller.signal,
    {
      reserveVendorSlot: async () => {
        events.push('reserve');
        return {
          consume: () => {
            events.push('consume');
            return true;
          },
        };
      },
      sendTokenRefresh,
      sendVendorRead,
      prepareOAuthRefresh,
    }
  )({
    scope: {
      merchantId: 'synthetic-merchant',
      integrationId: 'synthetic-integration',
      shopId: 'oauth',
      countryCode: 'NG',
      marketplaceKey: 'oauth',
      authorizationId: null,
      environment: 'staging',
    },
    version: 'v1',
    accessToken: 'synthetic-access',
    tokenExpiresAt: expired ? 0 : Date.now() + 86_400_000,
  });
  return {
    run: () => getOrders(client),
    events,
    sendVendorRead,
    sendTokenRefresh,
    prepareOAuthRefresh,
    controller,
    persistConfirmed,
    releaseBeforeSend,
  };
}
it('separately admits the single read reattempt after a durable legacy OAuth refresh', async () => {
  const t = fixture();
  t.sendVendorRead.mockImplementation(async () => {
    t.events.push('read');
    return new Response('private upstream data', { status: 401 });
  });
  t.sendTokenRefresh.mockImplementationOnce(async () => {
    t.events.push('refresh');
    return Response.json({
      access_token: 'rotated-synthetic',
      expires_in: 3600,
      token_type: 'Bearer',
    });
  });
  await expect(t.run()).rejects.toThrow('failed after dispatch');
  expect(t.events).toEqual([
    'reserve',
    'consume',
    'read',
    'refresh',
    'persisted',
    'reserve',
    'consume',
    'read',
  ]);
  expect(
    new Headers(t.sendVendorRead.mock.calls[1]?.[1]?.headers).get(
      'authorization'
    )
  ).toBe('Bearer rotated-synthetic');
  expect(t.persistConfirmed).toHaveBeenCalledExactlyOnceWith({
    accessToken: 'rotated-synthetic',
    refreshToken: 'synthetic-refresh',
    tokenExpiresAt: expect.any(Number),
  });
  expect(t.sendTokenRefresh).toHaveBeenCalledExactlyOnceWith(
    'https://vendor-api-staging.jumia.com/token',
    expect.objectContaining({
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
    })
  );
});
it('releases the OAuth lease when cancelled before token dispatch', async () => {
  const t = fixture(true);
  const prepare = t.prepareOAuthRefresh.getMockImplementation();
  t.prepareOAuthRefresh.mockImplementationOnce(async (...args) => {
    const lease = await prepare?.(...args);
    t.controller.abort();
    return lease ?? null;
  });
  await expect(t.run()).rejects.toThrow('not attempted');
  expect(t.releaseBeforeSend).toHaveBeenCalledTimes(1);
  expect(t.persistConfirmed).not.toHaveBeenCalled();
  expect(t.sendTokenRefresh).not.toHaveBeenCalled();
  expect(t.sendVendorRead).not.toHaveBeenCalled();
});
it('never releases or replays across invocations after an indeterminate token dispatch', async () => {
  const t = fixture(true);
  t.sendTokenRefresh.mockImplementationOnce(async () => {
    t.controller.abort();
    throw Error('synthetic indeterminate');
  });
  await expect(t.run()).rejects.toThrow('unconfirmed');
  expect(t.releaseBeforeSend).not.toHaveBeenCalled();
  expect(t.persistConfirmed).not.toHaveBeenCalled();
  expect(t.sendTokenRefresh).toHaveBeenCalledTimes(1);
  expect(t.sendVendorRead).not.toHaveBeenCalled();
  const next = fixture(true, t.prepareOAuthRefresh);
  await expect(next.run()).rejects.toThrow('not attempted');
  expect(next.sendVendorRead).not.toHaveBeenCalled();
  expect(next.sendTokenRefresh).not.toHaveBeenCalled();
});
