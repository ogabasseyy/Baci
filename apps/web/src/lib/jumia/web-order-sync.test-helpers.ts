import { vi } from 'vitest';
import { item, order } from './order-sync.test-helpers';
import { runJumiaWebOrderSync } from './web-order-sync';
import type { JumiaWebOrderCredentialScope } from './web-order-sync-credential';

export const leaseId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const canonicalId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const checkpoint = '2026-04-25T09:00:00Z';
export const row = {
  id: '11111111-1111-4111-8111-111111111111',
  merchant_id: '22222222-2222-4222-8222-222222222222',
  jumia_authorization_id: '33333333-3333-4333-8333-333333333333',
  shop_id: 'shop-1',
  country_code: 'NG',
  marketplace_key: 'NG-RETAIL',
  connection_method: 'self_authorization',
  platform: 'jumia' as const,
  is_active: true as const,
  last_sync_at: '2026-04-25T07:00:00.000Z',
  sync_config: { orders: true, stock: false },
};
export function selection() {
  return {
    row,
    environment: 'staging' as const,
    leaseId,
    credentialVersion: '1',
    checkpoint,
    expiresAt: Date.now() + 60_000,
  };
}
export const itemsPage = {
  orderId: order.id,
  orderNumber: order.number,
  items: [item],
};
export const listing = { orders: [order], isLastPage: true, nextToken: null };
export const empty = { orders: [], isLastPage: true, nextToken: null };
export function setup() {
  const controller = new AbortController();
  const scope = { environment: 'staging' as const, signal: controller.signal };
  const loadCredential = vi.fn(async (bound: JumiaWebOrderCredentialScope) => ({
    scope: bound,
    version: '1',
    accessToken: 'synthetic-access',
    tokenExpiresAt: Date.now() + 86_400_000,
  }));
  const sendVendorRead =
    vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  const sendClaimedNotification = vi.fn(async () => true);
  const claimOrderNotification = vi.fn(
    async (): Promise<
      | { status: 'claimed'; sendAndRecordOnce: typeof sendClaimedNotification }
      | { status: 'delivered' }
      | null
    > => ({ status: 'claimed', sendAndRecordOnce: sendClaimedNotification })
  );
  const ports = {
    selectActiveIntegrations: vi.fn(async () => [selection()]),
    loadCredential,
    reserveVendorSlot: vi.fn(
      async (): Promise<{ consume: () => boolean } | null> => ({
        consume: () => true,
      })
    ),
    prepareOAuthRefresh: vi.fn(async () => null),
    sendTokenRefresh: vi.fn<typeof fetch>(),
    sendVendorRead,
    persistCanonicalOrderAndItems: vi.fn(async () => ({
      canonicalId,
      jumiaOrderId: order.id,
    })),
    write_jumia_order_scheduler_cache: vi.fn(async () => true),
    claimOrderNotification,
    finish_jumia_order_scheduler_cursor: vi.fn(async () => true),
  };
  function reply(...pages: unknown[]) {
    for (const page of pages)
      sendVendorRead.mockResolvedValueOnce(Response.json(page));
  }
  return {
    controller,
    scope,
    ports,
    sendClaimedNotification,
    reply,
    run: () => runJumiaWebOrderSync(scope, ports),
  };
}
