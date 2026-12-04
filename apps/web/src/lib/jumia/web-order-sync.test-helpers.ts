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
    priorCursor: row.last_sync_at,
    updatedAfter: '2026-04-25T06:50:00Z',
    checkpoint,
    expiresAt: Date.now() + 60_000,
  };
}
export function nativeOAuthSelection() {
  return {
    windowId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    leaseId,
    environment: 'staging' as const,
    credentialVersion: '1',
    priorCursor: '2026-04-25T07:00:00Z',
    updatedAfter: '2026-04-25T06:50:00Z',
    checkpoint,
    expiresAt: Date.now() + 60_000,
    row: {
      id: row.id,
      merchant_id: row.merchant_id,
      shop_id: 'f1111111-1111-4111-8111-111111111111',
      country_code: null,
      marketplace_key: 'oauth',
      connection_method: 'oauth',
      jumia_authorization_id: null,
      sync_config: { orders: true, stock: false },
      platform: 'jumia' as const,
      is_active: true as const,
    },
    oauthAuthority: {
      connectionType: 'oauth' as const,
      shopId: 'f1111111-1111-4111-8111-111111111111',
      familyId: 'f2222222-2222-4222-8222-222222222222',
      credentialVersion: '1',
      orderCountries: ['GH', 'NG'],
    },
  };
}
export const itemsPage = {
  orderId: order.id,
  orderNumber: order.number,
  items: [item],
};
export const listing = { orders: [order], isLastPage: true, nextToken: null };
export const empty = { orders: [], isLastPage: true, nextToken: null };
type Ports = Parameters<typeof runJumiaWebOrderSync>[1];
type WindowRequest = Parameters<Ports['attestOrderWindow']>[0];
export function readyWindow(
  window: WindowRequest,
  completed: ReadonlySet<string> = new Set()
) {
  return {
    ...window,
    status: 'ready',
    members: window.members.map((member) => ({
      ...member,
      status: completed.has(member.orderId) ? 'completed' : 'pending',
    })),
  };
}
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
  const claimOrderNotification = vi.fn<Ports['claimOrderNotification']>(
    async () => ({
      status: 'claimed',
      sendAndRecordOnce: sendClaimedNotification,
    })
  );
  const ports = {
    selectActiveIntegrations: vi.fn<Ports['selectActiveIntegrations']>(
      async () => [selection()]
    ),
    loadCredential,
    attestOrderWindow: vi.fn<Ports['attestOrderWindow']>(async (window) =>
      readyWindow(window)
    ),
    reserveVendorSlot: vi.fn(
      async (): Promise<{ consume: () => boolean } | null> => ({
        consume: () => true,
      })
    ),
    prepareOAuthRefresh: vi.fn(async () => null),
    sendTokenRefresh: vi.fn<typeof fetch>(),
    sendVendorRead,
    recordNativeOrderReadPressure: vi.fn(async () => true),
    verifyCompletedOrderItems: vi.fn(async () => true),
    persistCanonicalOrderAndItems: vi.fn<
      Ports['persistCanonicalOrderAndItems']
    >(async () => ({
      canonicalId,
      jumiaOrderId: order.id,
    })),
    write_jumia_order_scheduler_cache: vi.fn<
      Ports['write_jumia_order_scheduler_cache']
    >(async () => true),
    claimOrderNotification,
    finish_jumia_order_scheduler_cursor: vi.fn<
      Ports['finish_jumia_order_scheduler_cursor']
    >(async () => true),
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

export function setupDenseWindow(source: readonly (typeof order)[]) {
  const job = setup();
  const ports = job.ports;
  const memberIds = source.map((member) => member.id);
  const canonicalByMember = new Map(
    memberIds.map((memberId, index) => [
      memberId,
      `bbbbbbbb-bbbb-4bbb-8bbb-${String(index).padStart(12, '0')}`,
    ])
  );
  // Durable synthetic state belongs to the test ports, never to the driver.
  const completed = new Set<string>();
  const cached = new Map<string, string>();
  const listedTokens: (string | null)[] = [];
  const itemReads: string[] = [];
  const settled: string[] = [];
  let activeLease = leaseId;
  let remainingReads = 0;
  ports.selectActiveIntegrations.mockImplementation(async () => [
    { ...selection(), leaseId: activeLease },
  ]);
  ports.reserveVendorSlot.mockImplementation(async () =>
    remainingReads-- > 0 ? { consume: () => true } : null
  );
  ports.sendVendorRead.mockImplementation((url) => {
    const request = new URL(url);
    const itemOrderId = request.searchParams.get('orderId');
    if (itemOrderId !== null) {
      itemReads.push(itemOrderId);
      return Promise.resolve(
        Response.json({ ...itemsPage, orderId: itemOrderId })
      );
    }
    const token = request.searchParams.get('token');
    listedTokens.push(token);
    const offset = token === null ? 0 : Number(token);
    const isLastPage = offset + 100 >= source.length;
    return Promise.resolve(
      Response.json({
        orders: source.slice(offset, offset + 100),
        isLastPage,
        nextToken: isLastPage ? null : String(offset + 100),
      })
    );
  });
  ports.attestOrderWindow.mockImplementation((window) => {
    if (
      window.leaseId !== activeLease ||
      window.updatedBefore !== checkpoint ||
      window.priorCursor !== row.last_sync_at ||
      window.members.length !== source.length ||
      window.members.some(
        (member, index) =>
          member.orderId !== source[index]?.id ||
          member.updatedAt !== source[index]?.updatedAt ||
          member.totalItems !== source[index]?.totalItems
      )
    )
      return Promise.resolve({ status: 'held' });
    return Promise.resolve(readyWindow(window, completed));
  });
  ports.persistCanonicalOrderAndItems.mockImplementation(
    (lease, member, items) => {
      const exactId = canonicalByMember.get(member.id);
      if (
        lease !== activeLease ||
        items.length !== 1 ||
        items[0]?.id !== item.id ||
        !exactId
      )
        return Promise.resolve(null);
      return Promise.resolve({ canonicalId: exactId, jumiaOrderId: member.id });
    }
  );
  ports.write_jumia_order_scheduler_cache.mockImplementation(
    ({ p_lease_id, p_cache }) => {
      if (
        p_lease_id !== activeLease ||
        !p_cache.baci_order_id ||
        cached.has(p_cache.jumia_order_id)
      )
        return Promise.resolve(false);
      cached.set(p_cache.jumia_order_id, p_cache.baci_order_id);
      return Promise.resolve(true);
    }
  );
  ports.claimOrderNotification.mockImplementation(
    (lease, memberId, canonical) => {
      if (
        lease !== activeLease ||
        canonical !== cached.get(memberId) ||
        completed.has(memberId)
      )
        return Promise.resolve(null);
      return Promise.resolve({
        status: 'claimed',
        sendAndRecordOnce() {
          settled.push(memberId);
          completed.add(memberId);
          return Promise.resolve(true);
        },
      });
    }
  );
  ports.finish_jumia_order_scheduler_cursor.mockImplementation(
    async ({ p_lease_id, p_last_sync_at }) =>
      p_lease_id === activeLease &&
      p_last_sync_at === checkpoint &&
      completed.size === source.length
  );

  return {
    completed,
    finish: ports.finish_jumia_order_scheduler_cursor,
    listedTokens,
    itemReads,
    settled,
    runTick: (tick: number, readBudget: number) => {
      activeLease = `aaaaaaaa-aaaa-4aaa-8aaa-${String(tick).padStart(12, '0')}`;
      remainingReads = readBudget;
      return job.run();
    },
  };
}
