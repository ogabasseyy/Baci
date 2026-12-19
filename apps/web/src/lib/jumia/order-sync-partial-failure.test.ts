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

  it('holds the original cursor on a partial failure', async () => {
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
    const syncCursorQuery = createCursorQuery();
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
    expect(syncCursorQuery.update.mock.calls[0]?.[0]).not.toHaveProperty(
      'last_sync_at'
    );
    const updatePayload = syncCursorQuery.update.mock.calls[0]?.[0];
    expect(updatePayload).toEqual(
      expect.objectContaining({
        sync_error: expect.stringContaining('cursor not advanced'),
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
    const syncCursorQuery = createCursorQuery();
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
        expect.stringContaining('Jumia notification pending reconciliation'),
      ])
    );
    const updatePayload = syncCursorQuery.update.mock.calls[0]?.[0];
    expect(updatePayload).toEqual(
      expect.objectContaining({
        sync_error: expect.stringContaining('cursor not advanced'),
      })
    );
    expect(updatePayload).not.toHaveProperty('last_sync_at');
  });
});
