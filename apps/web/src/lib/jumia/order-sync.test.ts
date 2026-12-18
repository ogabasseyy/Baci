import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyMerchant } from '@/lib/expo-push';
import { getAllOrders, getOrderItems } from '@/lib/jumia/orders';

const mocks = vi.hoisted(() => ({
  forIntegration: vi.fn(),
  updateStock: vi.fn(),
}));

vi.mock('@/lib/jumia/client', () => ({
  JumiaClient: {
    forIntegration: mocks.forIntegration,
  },
}));

vi.mock('@/lib/jumia/feeds', () => ({
  updateStock: mocks.updateStock,
}));

vi.mock('@/lib/jumia/orders', () => ({
  getAllOrders: vi.fn(),
  getOrderItems: vi.fn(),
}));

vi.mock('@/lib/expo-push', () => ({
  notifyMerchant: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import { syncJumiaOrdersForActiveIntegrations } from './order-sync';
import {
  createQuery,
  createSupabaseMock,
  item,
  order,
} from './order-sync.test-helpers';

describe('syncJumiaOrdersForActiveIntegrations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('never loads credentials without explicit order opt-in', async () => {
    const configs = [null, {}, { orders: false }, { orders: 'true' }];
    const marketplaceQuery = createQuery(
      {
        data: configs.map((sync_config, i) => ({
          id: String(i),
          merchant_id: String(i),
          sync_config,
        })),
        error: null,
      },
      { terminalEqCall: 2 }
    );
    const supabase = createSupabaseMock({
      marketplace_integrations: [marketplaceQuery],
    });
    await syncJumiaOrdersForActiveIntegrations(supabase);
    expect(mocks.forIntegration).not.toHaveBeenCalled();
  });

  it('returns an empty result when there are no active Jumia integrations', async () => {
    const marketplaceQuery = createQuery(
      { data: [], error: null },
      { terminalEqCall: 2 }
    );
    const supabase = createSupabaseMock({
      marketplace_integrations: [marketplaceQuery],
    });

    const result = await syncJumiaOrdersForActiveIntegrations(supabase);

    expect(result).toEqual({
      integrations: 0,
      synced: 0,
      canonicalCreated: 0,
      canonicalUpdated: 0,
      notified: 0,
      stockUpdated: 0,
      orderErrors: 0,
      errors: [],
    });
    expect(mocks.forIntegration).not.toHaveBeenCalled();
  });

  it.each([
    true,
    false,
  ])('imports and notifies for Self Authorization without dispatching stock (stored stock=%s)', async (stock) => {
    const marketplaceQuery = createQuery(
      {
        data: [
          {
            id: 'integration-1',
            merchant_id: 'merchant-1',
            shop_id: 'shop-1',
            connection_method: 'self_authorization',
            jumia_authorization_id: 'authorization-1',
            last_sync_at: '2026-04-25T07:00:00.000Z',
            sync_config: { orders: true, stock, other_setting: 'preserved' },
          },
        ],
        error: null,
      },
      { terminalEqCall: 2 }
    );
    const existingJumiaQuery = createQuery({
      data: [
        {
          jumia_order_id: order.id,
          notification_sent: false,
          baci_order_id: null,
        },
      ],
      error: null,
    });
    const existingCanonicalQuery = createQuery({ data: [], error: null });
    const insertOrderQuery = createQuery({
      data: {
        id: 'baci-order-1',
        external_id: order.id,
        tracking_token: 'tracking-token',
      },
      error: null,
    });
    const cacheQuery = createQuery({ error: null }, { terminalUpsert: true });
    const notifyUpdateQuery = createQuery({
      data: { jumia_order_id: order.id },
      error: null,
    });
    const syncCursorQuery = createQuery({ error: null }, { terminalEqCall: 1 });
    const stockScopeQuery = createQuery(
      { data: [{ marketplace_key: 'NG-main' }], error: null },
      { terminalEqCall: 4 }
    );
    const supabase = createSupabaseMock(
      {
        marketplace_integrations: [
          marketplaceQuery,
          syncCursorQuery,
          stockScopeQuery,
        ],
        jumia_orders: [existingJumiaQuery, cacheQuery, notifyUpdateQuery],
        orders: [existingCanonicalQuery, insertOrderQuery],
      },
      {
        replace_order_items: [{ error: null }],
      }
    );

    mocks.forIntegration.mockResolvedValue({ client: true });
    vi.mocked(getAllOrders).mockResolvedValue([order]);
    vi.mocked(getOrderItems).mockResolvedValue({
      orderId: order.id,
      orderNumber: order.number,
      items: [item],
    });
    vi.mocked(notifyMerchant).mockResolvedValue({
      sent: 1,
      failed: 0,
      errors: [],
    });

    const result = await syncJumiaOrdersForActiveIntegrations(supabase);

    expect(result.synced).toBe(1);
    expect(result.errors).toEqual([]);
    expect(result.notified).toBe(1);
    expect(result.canonicalCreated).toBe(1);
    expect(notifyMerchant).toHaveBeenCalledWith(
      'merchant-1',
      'Jumia Order',
      expect.stringContaining('Order #12345'),
      expect.objectContaining({
        order_id: 'baci-order-1',
        source: 'jumia',
        jumia_order_id: order.id,
      }),
      'orders',
      undefined
    );
    expect(notifyUpdateQuery.update).toHaveBeenCalledWith({
      notification_sent: true,
    });
    expect(syncCursorQuery.update).toHaveBeenCalledWith({
      last_sync_at: expect.any(String),
      sync_error: null,
      sync_config: { orders: true, stock, other_setting: 'preserved' },
    });
    expect(mocks.updateStock).not.toHaveBeenCalled();
    expect(stockScopeQuery.select).not.toHaveBeenCalled();
    expect(result.stockUpdated).toBe(0);
  });

  it('skips resending a push that a previous run already delivered', async () => {
    const marketplaceQuery = createQuery(
      {
        data: [
          {
            id: 'integration-1',
            merchant_id: 'merchant-1',
            shop_id: 'shop-1',
            connection_method: 'self_authorization',
            jumia_authorization_id: 'authorization-1',
            last_sync_at: '2026-04-25T07:00:00.000Z',
            sync_config: { orders: true },
          },
        ],
        error: null,
      },
      { terminalEqCall: 2 }
    );
    const existingJumiaQuery = createQuery({
      data: [
        {
          jumia_order_id: order.id,
          notification_sent: false,
          baci_order_id: null,
        },
      ],
      error: null,
    });
    const existingCanonicalQuery = createQuery({ data: [], error: null });
    const insertOrderQuery = createQuery({
      data: {
        id: 'baci-order-1',
        external_id: order.id,
        tracking_token: 'tracking-token',
      },
      error: null,
    });
    const cacheQuery = createQuery({ error: null }, { terminalUpsert: true });
    const notifyUpdateQuery = createQuery({
      data: { jumia_order_id: order.id },
      error: null,
    });
    const deliveredQuery = createQuery(
      { data: [{ id: 'attempt-1' }], error: null },
      { terminalIn: true }
    );
    const syncCursorQuery = createQuery({ error: null }, { terminalEqCall: 1 });
    const supabase = createSupabaseMock(
      {
        marketplace_integrations: [marketplaceQuery, syncCursorQuery],
        jumia_orders: [existingJumiaQuery, cacheQuery, notifyUpdateQuery],
        orders: [existingCanonicalQuery, insertOrderQuery],
        push_notification_attempts: [deliveredQuery],
      },
      {
        replace_order_items: [{ error: null }],
      }
    );

    mocks.forIntegration.mockResolvedValue({ client: true });
    vi.mocked(getAllOrders).mockResolvedValue([order]);
    vi.mocked(getOrderItems).mockResolvedValue({
      orderId: order.id,
      orderNumber: order.number,
      items: [item],
    });

    const result = await syncJumiaOrdersForActiveIntegrations(supabase);

    expect(result.synced).toBe(1);
    expect(result.notified).toBe(0);
    expect(notifyMerchant).not.toHaveBeenCalled();
    // The stale marker is repaired so later runs skip via the cheap check.
    expect(notifyUpdateQuery.update).toHaveBeenCalledWith({
      notification_sent: true,
    });
  });

  it('forwards the restricted credential client when creating Jumia clients', async () => {
    const marketplaceQuery = createQuery(
      {
        data: [
          {
            id: 'integration-1',
            merchant_id: 'merchant-1',
            shop_id: 'shop-1',
            connection_method: 'self_authorization',
            jumia_authorization_id: 'authorization-1',
            last_sync_at: '2026-04-25T07:00:00.000Z',
            sync_config: { orders: true },
          },
        ],
        error: null,
      },
      { terminalEqCall: 2 }
    );
    const existingJumiaQuery = createQuery({ data: [], error: null });
    const existingCanonicalQuery = createQuery({ data: [], error: null });
    const syncCursorQuery = createQuery({ error: null }, { terminalEqCall: 1 });
    const supabase = createSupabaseMock({
      marketplace_integrations: [marketplaceQuery, syncCursorQuery],
      jumia_orders: [existingJumiaQuery],
      orders: [existingCanonicalQuery],
    });

    mocks.forIntegration.mockResolvedValue({ client: true });
    vi.mocked(getAllOrders).mockResolvedValue([]);
    const credentialClient = { credential: true };

    await syncJumiaOrdersForActiveIntegrations(supabase, {
      credentialClient: credentialClient as never,
    });

    expect(mocks.forIntegration).toHaveBeenCalledWith(
      supabase,
      'merchant-1',
      'integration-1',
      { credentialClient, vpsOrderSend: expect.any(Function) }
    );
  });

  it('keeps the sync cursor in place when every Jumia order fails', async () => {
    const marketplaceQuery = createQuery(
      {
        data: [
          {
            id: 'integration-1',
            merchant_id: 'merchant-1',
            shop_id: 'shop-1',
            last_sync_at: '2026-04-25T07:00:00.000Z',
            sync_config: { orders: true },
          },
        ],
        error: null,
      },
      { terminalEqCall: 2 }
    );
    const existingJumiaQuery = createQuery({ data: [], error: null });
    const existingCanonicalQuery = createQuery({ data: [], error: null });
    const syncCursorQuery = createQuery({ error: null }, { terminalEqCall: 1 });
    const supabase = createSupabaseMock({
      marketplace_integrations: [marketplaceQuery, syncCursorQuery],
      jumia_orders: [existingJumiaQuery],
      orders: [existingCanonicalQuery],
    });

    mocks.forIntegration.mockResolvedValue({ client: true });
    vi.mocked(getAllOrders).mockResolvedValue([order]);
    vi.mocked(getOrderItems).mockRejectedValue(new Error('item API timeout'));

    const result = await syncJumiaOrdersForActiveIntegrations(supabase);

    expect(result).toEqual({
      integrations: 1,
      synced: 0,
      canonicalCreated: 0,
      canonicalUpdated: 0,
      notified: 0,
      stockUpdated: 0,
      orderErrors: 1,
      errors: ['merchant-1/jumia-order-1: item API timeout'],
    });
    const updatePayload = syncCursorQuery.update.mock.calls[0]?.[0] as
      | Record<string, unknown>
      | undefined;
    expect(updatePayload).toEqual(
      expect.objectContaining({
        sync_error: expect.stringContaining('cursor not advanced'),
      })
    );
    expect(updatePayload).not.toHaveProperty('last_sync_at');
    expect(updatePayload?.sync_config).toEqual(
      expect.objectContaining({
        jumia_full_failure: expect.objectContaining({
          cursor: '2026-04-25T07:00:00.000Z',
          count: 1,
        }),
      })
    );
  });

  it('never advances the cursor past unpersisted orders on repeated full failures', async () => {
    const marketplaceQuery = createQuery(
      {
        data: [
          {
            id: 'integration-1',
            merchant_id: 'merchant-1',
            shop_id: 'shop-1',
            last_sync_at: '2026-04-25T07:00:00.000Z',
            sync_config: {
              orders: true,
              jumia_full_failure: {
                cursor: '2026-04-25T07:00:00.000Z',
                count: 5,
              },
            },
          },
        ],
        error: null,
      },
      { terminalEqCall: 2 }
    );
    const existingJumiaQuery = createQuery({ data: [], error: null });
    const existingCanonicalQuery = createQuery({ data: [], error: null });
    const syncCursorQuery = createQuery({ error: null }, { terminalEqCall: 1 });
    const supabase = createSupabaseMock({
      marketplace_integrations: [marketplaceQuery, syncCursorQuery],
      jumia_orders: [existingJumiaQuery],
      orders: [existingCanonicalQuery],
    });

    mocks.forIntegration.mockResolvedValue({ client: true });
    vi.mocked(getAllOrders).mockResolvedValue([order]);
    vi.mocked(getOrderItems).mockRejectedValue(new Error('item API timeout'));

    const result = await syncJumiaOrdersForActiveIntegrations(supabase);

    expect(result.orderErrors).toBe(1);
    const updatePayload = syncCursorQuery.update.mock.calls[0]?.[0] as
      | Record<string, unknown>
      | undefined;
    expect(updatePayload).not.toHaveProperty('last_sync_at');
    expect(updatePayload?.sync_config).toEqual(
      expect.objectContaining({
        jumia_full_failure: expect.objectContaining({
          cursor: '2026-04-25T07:00:00.000Z',
          count: 6,
        }),
      })
    );
  });

  it('persists a stable lower bound when a never-synced integration fully fails', async () => {
    const marketplaceQuery = createQuery(
      {
        data: [
          {
            id: 'integration-1',
            merchant_id: 'merchant-1',
            shop_id: 'shop-1',
            last_sync_at: null,
            sync_config: { orders: true },
          },
        ],
        error: null,
      },
      { terminalEqCall: 2 }
    );
    const existingJumiaQuery = createQuery({ data: [], error: null });
    const existingCanonicalQuery = createQuery({ data: [], error: null });
    const syncCursorQuery = createQuery({ error: null }, { terminalEqCall: 1 });
    const supabase = createSupabaseMock({
      marketplace_integrations: [marketplaceQuery, syncCursorQuery],
      jumia_orders: [existingJumiaQuery],
      orders: [existingCanonicalQuery],
    });

    mocks.forIntegration.mockResolvedValue({ client: true });
    vi.mocked(getAllOrders).mockResolvedValue([order]);
    vi.mocked(getOrderItems).mockRejectedValue(new Error('item API timeout'));

    const result = await syncJumiaOrdersForActiveIntegrations(supabase);

    expect(result.orderErrors).toBe(1);
    const updatePayload = syncCursorQuery.update.mock.calls[0]?.[0] as
      | Record<string, unknown>
      | undefined;
    // The persisted bound pins the next run's window instead of letting a
    // recomputed seven-day lookback age the failed order out.
    expect(typeof updatePayload?.last_sync_at).toBe('string');
    const lowerBoundAgeMs =
      Date.now() - Date.parse(updatePayload?.last_sync_at as string);
    expect(lowerBoundAgeMs).toBeGreaterThan(6.9 * 86_400_000);
    expect(lowerBoundAgeMs).toBeLessThan(7.1 * 86_400_000);
    expect(updatePayload?.sync_config).toEqual(
      expect.objectContaining({
        jumia_full_failure: expect.objectContaining({
          cursor: 'initial-sync',
          count: 1,
        }),
      })
    );
  });

  it('parks the sync cursor at the earliest failed Jumia order', async () => {
    const secondOrder = {
      ...order,
      id: 'jumia-order-2',
      number: '23456',
      updatedAt: '2026-04-25T08:03:00.000Z',
    };
    const marketplaceQuery = createQuery(
      {
        data: [
          {
            id: 'integration-1',
            merchant_id: 'merchant-1',
            shop_id: 'shop-1',
            last_sync_at: '2026-04-25T07:00:00.000Z',
            sync_config: { orders: true },
          },
        ],
        error: null,
      },
      { terminalEqCall: 2 }
    );
    const existingJumiaQuery = createQuery({
      data: [
        {
          jumia_order_id: order.id,
          notification_sent: true,
          baci_order_id: 'baci-order-1',
        },
        {
          jumia_order_id: secondOrder.id,
          notification_sent: true,
          baci_order_id: null,
        },
      ],
      error: null,
    });
    const existingCanonicalQuery = createQuery({
      data: [
        {
          id: 'baci-order-1',
          external_id: order.id,
          tracking_token: 'tracking-token',
        },
      ],
      error: null,
    });
    const updateOrderQuery = createQuery({
      data: {
        id: 'baci-order-1',
        external_id: order.id,
        tracking_token: 'tracking-token',
      },
      error: null,
    });
    const cacheQuery = createQuery({ error: null }, { terminalUpsert: true });
    const syncCursorQuery = createQuery({ error: null }, { terminalEqCall: 1 });
    const supabase = createSupabaseMock(
      {
        marketplace_integrations: [marketplaceQuery, syncCursorQuery],
        jumia_orders: [existingJumiaQuery, cacheQuery],
        orders: [existingCanonicalQuery, updateOrderQuery],
      },
      {
        replace_order_items_suppressing_order_notifications: [{ error: null }],
      }
    );

    mocks.forIntegration.mockResolvedValue({ client: true });
    vi.mocked(getAllOrders).mockResolvedValue([order, secondOrder]);
    vi.mocked(getOrderItems)
      .mockResolvedValueOnce({
        orderId: order.id,
        orderNumber: order.number,
        items: [item],
      })
      .mockRejectedValueOnce(new Error('item API timeout'));

    const result = await syncJumiaOrdersForActiveIntegrations(supabase);

    expect(result.synced).toBe(1);
    expect(result.canonicalUpdated).toBe(1);
    expect(result.orderErrors).toBe(1);
    expect(result.errors).toEqual([
      'merchant-1/jumia-order-2: item API timeout',
    ]);
    const updatePayload = syncCursorQuery.update.mock.calls[0]?.[0] as
      | Record<string, unknown>
      | undefined;
    expect(updatePayload).toEqual(
      expect.objectContaining({
        last_sync_at: '2026-04-25T08:03:00.000Z',
        sync_error: expect.stringContaining(
          'cursor parked at earliest failed order'
        ),
      })
    );
  });

  it('treats failed Jumia push notifications as sync errors', async () => {
    const marketplaceQuery = createQuery(
      {
        data: [
          {
            id: 'integration-1',
            merchant_id: 'merchant-1',
            shop_id: 'shop-1',
            last_sync_at: '2026-04-25T07:00:00.000Z',
            sync_config: { orders: true },
          },
        ],
        error: null,
      },
      { terminalEqCall: 2 }
    );
    const existingJumiaQuery = createQuery({
      data: [
        {
          jumia_order_id: order.id,
          notification_sent: false,
          baci_order_id: null,
        },
      ],
      error: null,
    });
    const existingCanonicalQuery = createQuery({ data: [], error: null });
    const insertOrderQuery = createQuery({
      data: {
        id: 'baci-order-1',
        external_id: order.id,
        tracking_token: 'tracking-token',
      },
      error: null,
    });
    const cacheQuery = createQuery({ error: null }, { terminalUpsert: true });
    const notifyUpdateQuery = createQuery({
      data: { jumia_order_id: order.id },
      error: null,
    });
    const syncCursorQuery = createQuery({ error: null }, { terminalEqCall: 1 });
    const supabase = createSupabaseMock(
      {
        marketplace_integrations: [marketplaceQuery, syncCursorQuery],
        jumia_orders: [existingJumiaQuery, cacheQuery, notifyUpdateQuery],
        orders: [existingCanonicalQuery, insertOrderQuery],
      },
      {
        replace_order_items: [{ error: null }],
      }
    );

    mocks.forIntegration.mockResolvedValue({ client: true });
    vi.mocked(getAllOrders).mockResolvedValue([order]);
    vi.mocked(getOrderItems).mockResolvedValue({
      orderId: order.id,
      orderNumber: order.number,
      items: [item],
    });
    vi.mocked(notifyMerchant).mockResolvedValue({
      sent: 1,
      failed: 1,
      errors: ['Expo outage'],
    });

    const result = await syncJumiaOrdersForActiveIntegrations(supabase);

    expect(result.synced).toBe(0);
    expect(result.canonicalCreated).toBe(1);
    expect(result.notified).toBe(0);
    expect(result.orderErrors).toBe(1);
    expect(notifyUpdateQuery.update).not.toHaveBeenCalled();
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'Failed to notify merchant for Jumia order: Expo outage'
        ),
      ])
    );
    const updatePayload = syncCursorQuery.update.mock.calls[0]?.[0] as
      | Record<string, unknown>
      | undefined;
    expect(updatePayload).toEqual(
      expect.objectContaining({
        sync_error: expect.stringContaining('cursor not advanced'),
      })
    );
    expect(updatePayload).not.toHaveProperty('last_sync_at');
  });
});
