import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JumiaClient } from '@/lib/jumia/client';
import { getAllOrders, getOrderItems } from '@/lib/jumia/orders';
import { createSupabaseMock } from './order-sync.test-helpers';
import { createCursorQuery } from './order-sync-cursor.test-helpers';

const mocks = vi.hoisted(() => ({
  forIntegration: vi.fn(),
}));

vi.mock('@/lib/jumia/client', () => ({
  JumiaClient: {
    forIntegration: mocks.forIntegration,
  },
}));

vi.mock('@/lib/jumia/orders', () => ({
  getAllOrders: vi.fn(),
  getOrderItems: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock('./order-sync-operations', () => ({
  buildExistingJumiaCacheEntry: vi.fn(),
  buildSyncedJumiaCacheRow: vi.fn(),
  loadExistingCanonicalOrders: vi.fn(),
  loadExistingJumiaOrders: vi.fn(),
  upsertCanonicalOrder: vi.fn(),
}));

import {
  buildExistingJumiaCacheEntry,
  buildSyncedJumiaCacheRow,
  loadExistingCanonicalOrders,
  loadExistingJumiaOrders,
  upsertCanonicalOrder,
} from './order-sync-operations';
import {
  type SyncJumiaOrderIntegrationDependencies,
  syncJumiaOrderIntegration,
} from './sync-jumia-order-integration';

const dependencies = {
  createClient: (supabase, merchantId, integrationId) =>
    mocks.forIntegration(
      supabase,
      merchantId,
      integrationId
    ) as Promise<JumiaClient>,
  getAllOrders,
  getOrderItems,
  buildExistingJumiaCacheEntry,
  buildSyncedJumiaCacheRow,
  loadExistingCanonicalOrders,
  loadExistingJumiaOrders,
  notifySyncedJumiaOrder: vi.fn(),
  upsertCanonicalOrder,
} satisfies SyncJumiaOrderIntegrationDependencies;

const result = {
  integrations: 1,
  synced: 0,
  canonicalCreated: 0,
  canonicalUpdated: 0,
  notified: 0,
  stockUpdated: 0,
  orderErrors: 0,
  errors: [],
};

const integration = {
  id: 'integration-1',
  merchant_id: 'merchant-1',
  shop_id: 'shop-1',
  last_sync_at: null,
  sync_config: { orders: true },
};

describe('syncJumiaOrderIntegration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('skips disabled order synchronization without loading credentials', async () => {
    const disabledIntegration = {
      ...integration,
      sync_config: { orders: false },
    };

    await expect(
      syncJumiaOrderIntegration(
        {} as SupabaseClient,
        disabledIntegration,
        result,
        dependencies
      )
    ).resolves.toBeUndefined();

    expect(mocks.forIntegration).not.toHaveBeenCalled();
  });

  it('rejects an empty acknowledgment before fetching the first listing', async () => {
    const cursor = createCursorQuery({ data: null, error: null });
    await expect(
      syncJumiaOrderIntegration(
        createSupabaseMock({ marketplace_integrations: [cursor] }),
        integration,
        structuredClone(result),
        dependencies
      )
    ).rejects.toThrow('cursor');
    expect(cursor.is).toHaveBeenCalledWith('last_sync_at', null);
    expect(getAllOrders).not.toHaveBeenCalled();
  });
  it('propagates provider listing failures to the integration caller', async () => {
    const stamp = createCursorQuery();
    mocks.forIntegration.mockResolvedValue({ client: true });
    vi.mocked(getAllOrders).mockRejectedValueOnce(
      new Error('Jumia API Error (503): synthetic upstream body')
    );

    await expect(
      syncJumiaOrderIntegration(
        createSupabaseMock({ marketplace_integrations: [stamp] }),
        { ...integration, last_sync_at: '2026-04-25T07:00:00Z' },
        structuredClone(result),
        dependencies
      )
    ).rejects.toThrow(/^Jumia API error: 503$/);
    expect(stamp.update).toHaveBeenCalledWith({
      sync_error: 'Jumia API error: 503',
    });
    expect(stamp.eq).toHaveBeenCalledWith(
      'last_sync_at',
      '2026-04-25T07:00:00Z'
    );
  });
});
