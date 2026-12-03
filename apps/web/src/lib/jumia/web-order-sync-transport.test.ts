import { expect, it, vi } from 'vitest';
import { getOrders } from './orders';
import { createJumiaWebOrderSyncTransport } from './web-order-sync-transport';

vi.mock('@/env', () => ({}));
it('does not let a later integration deadline extend or replace the job cancellation', async () => {
  const parent = new AbortController();
  const lease = new AbortController();
  const sendVendorRead = vi.fn<typeof fetch>();
  const reserveVendorSlot = vi.fn(async () => ({ consume: () => true }));
  const create = createJumiaWebOrderSyncTransport('staging', parent.signal, {
    sendVendorRead,
    reserveVendorSlot,
  });
  const client = create(
    {
      scope: {
        merchantId: 'merchant',
        integrationId: 'integration',
        shopId: 'shop',
        countryCode: 'NG',
        marketplaceKey: 'retail',
        authorizationId: 'grant',
        environment: 'staging',
      },
      version: '1',
      accessToken: 'synthetic',
      tokenExpiresAt: Date.now() + 86_400_000,
    },
    lease.signal
  );
  parent.abort();
  await expect(getOrders(client)).rejects.toThrow('not attempted');
  expect(reserveVendorSlot).not.toHaveBeenCalled();
  expect(sendVendorRead).not.toHaveBeenCalled();
});
