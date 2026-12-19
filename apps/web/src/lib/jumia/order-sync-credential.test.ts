import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAllOrders } from '@/lib/jumia/orders';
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
import { createQuery, createSupabaseMock } from './order-sync.test-helpers';

describe('syncJumiaOrdersForActiveIntegrations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    const syncCursorQuery = createCursorQuery();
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
});
