import { beforeEach, describe, expect, it, vi } from 'vitest';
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
  order,
} from './order-sync.test-helpers';

describe('syncJumiaOrdersForActiveIntegrations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    const syncCursorQuery = createCursorQuery();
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
    const syncCursorQuery = createCursorQuery();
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
    const syncCursorQuery = createCursorQuery();
    const bootstrap = createCursorQuery();
    const supabase = createSupabaseMock({
      marketplace_integrations: [marketplaceQuery, bootstrap, syncCursorQuery],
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
    const seed = bootstrap.update.mock.calls[0]?.[0] as {
      last_sync_at: string;
    };
    expect(updatePayload).not.toHaveProperty('last_sync_at');
    expect(typeof seed.last_sync_at).toBe('string');
    const lowerBoundAgeMs = Date.now() - Date.parse(seed.last_sync_at);
    expect(lowerBoundAgeMs).toBeGreaterThan(6.9 * 86_400_000);
    expect(lowerBoundAgeMs).toBeLessThan(7.1 * 86_400_000);
    expect(updatePayload?.sync_config).toEqual(
      expect.objectContaining({
        jumia_full_failure: expect.objectContaining({
          cursor: seed.last_sync_at,
          count: 1,
        }),
      })
    );
  });
});
