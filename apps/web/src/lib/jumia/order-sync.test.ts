import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyMerchant } from '@/lib/expo-push';
import { getAllOrders, getOrderItems } from '@/lib/jumia/orders';
import { createCursorQuery } from './order-sync-cursor.test-helpers';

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
    const syncCursorQuery = createCursorQuery();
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
      { onDeliveryRejected: expect.any(Function) }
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
      { data: { state: 'done', vps_delivered: true }, error: null },
      { terminalIn: true }
    );
    const syncCursorQuery = createCursorQuery();
    const supabase = createSupabaseMock(
      {
        marketplace_integrations: [marketplaceQuery, syncCursorQuery],
        jumia_orders: [existingJumiaQuery, cacheQuery, notifyUpdateQuery],
        orders: [existingCanonicalQuery, insertOrderQuery],
        jumia_edge_expo_delivery: [deliveredQuery],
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
});
