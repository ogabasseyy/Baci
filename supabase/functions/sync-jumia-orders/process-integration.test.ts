import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getValidToken = vi.hoisted(() => vi.fn());
const refreshToken = vi.hoisted(() => vi.fn());
const fetchOrders = vi.hoisted(() => vi.fn());

vi.mock('./token', () => ({
  getValidJumiaToken: getValidToken,
  refreshJumiaToken: refreshToken,
}));
vi.mock('./orders', () => ({ fetchAllJumiaOrders: fetchOrders }));

import { processJumiaIntegration } from './process-integration';

const syntheticConfig = {
  tokenConfig: {
    apiBase: 'https://vendor-api.example',
    clientId: 'client-id',
    refreshBufferMs: 300000,
    reserveSlot: async () => true,
  },
  ordersConfig: {
    apiBase: 'https://vendor-api.example',
    maxPages: 100,
    reserveSlot: async () => true,
  },
};

function createSupabase() {
  let enqueued: Record<string, unknown>[] = [];
  const query = {
    limit: vi.fn(async () => ({
      data: [] as Record<string, unknown>[],
      error: null,
    })),
    is: vi.fn(() => query),
    maybeSingle: vi.fn<
      () => Promise<{ data: { id: string } | null; error: null }>
    >(async () => ({ data: { id: 'integration-1' }, error: null })),
    neq: vi.fn(() => query),
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    in: vi.fn(() =>
      Promise.resolve({ data: [] as Record<string, unknown>[], error: null })
    ),
    update: vi.fn(() => query),
    upsert: vi.fn((_rows: unknown, _options: unknown) =>
      Promise.resolve({ data: null, error: null })
    ),
  };
  const mappings = {
    select: vi.fn(() => mappings),
    eq: vi.fn(() => mappings),
    update: vi.fn(() => mappings),
    data: [
      {
        id: 'mapping-1',
        product_id: 'product-1',
        variant_id: null,
        jumia_seller_sku: 'SKU-1',
        jumia_product_id: 'listing-1',
        baci_stock_at_last_sync: 2,
        last_feed_id: 'unsettled-legacy-feed',
      },
    ],
    error: null,
  };
  const products = {
    select: vi.fn(() => products),
    in: vi.fn().mockResolvedValue({
      data: [{ id: 'product-1', stock: 5, stock_quantity: 5 }],
      error: null,
    }),
  };
  const ledger = {
    select: vi.fn(() => ledger),
    eq: vi.fn(() => ledger),
    in: vi.fn(() => ledger),
    neq: vi.fn(() => ledger),
    limit: vi.fn(async () => ({
      data: enqueued,
      error: null,
    })),
    upsert: vi.fn((rows: Record<string, unknown>[], options: unknown) => {
      // Model obligations completed by another worker before the drain.
      enqueued = rows.map((row) => ({ ...row, state: 'done' }));
      return query.upsert(rows, options);
    }),
  };
  ledger.neq.mockImplementation(() => {
    ledger.limit.mockResolvedValueOnce({ data: [], error: null });
    return ledger;
  });
  return {
    query,
    ledger,
    from: vi.fn((table: string) => {
      if (table === 'jumia_product_mappings') return mappings;
      if (table === 'products') return products;
      if (table === 'jumia_edge_expo_delivery') return ledger;
      return query;
    }),
  };
}

const integration = {
  id: 'integration-1',
  merchant_id: 'merchant-1',
  shop_id: 'shop-1',
  marketplace_key: 'oauth',
  access_token: 'access-token',
  refresh_token: 'refresh-token',
  token_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  last_sync_at: null,
};

describe('processJumiaIntegration', () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it.each([
    true,
    false,
  ])('imports OAuth orders without stock requests (stored stock=%s)', async (stock) => {
    const supabase = createSupabase();
    const configuredIntegration = {
      ...integration,
      sync_config: { orders: true, stock },
    };
    const fetchRequest = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => {
        if (input === 'https://vendor-api.example/shops') {
          return Response.json({
            shops: [{ id: 'shop-1', businessClients: [{ status: 'active' }] }],
          });
        }
        if (input === 'https://vendor-api.example/feeds/products/stock') {
          return Response.json({ feedId: 'synthetic-stock-feed' });
        }
        throw new Error(`Unexpected synthetic request: ${input}`);
      });
    getValidToken.mockResolvedValue('access-token');
    fetchOrders.mockResolvedValue([
      {
        id: 'order-1',
        number: 1001,
        status: 'created',
        createdAt: '2026-09-02T00:00:00Z',
        shippingAddress: null,
        totalAmount: { currency: 'NGN', value: 1000 },
      },
    ]);
    const result = await processJumiaIntegration({
      supabase: supabase as never,
      integration: configuredIntegration,
      ...syntheticConfig,
    });

    expect(result).toEqual({ synced: 1, newOrders: 1, errors: [] });
    expect(fetchOrders).toHaveBeenCalledWith(
      expect.anything(),
      configuredIntegration,
      'access-token',
      expect.any(String),
      expect.any(String),
      expect.anything(),
      expect.any(Function)
    );
    expect(supabase.query.upsert).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          merchant_id: 'merchant-1',
          jumia_order_id: 'order-1',
        }),
      ],
      { onConflict: 'jumia_order_id' }
    );
    expect(supabase.query.update).toHaveBeenCalledWith({
      last_sync_at: expect.any(String),
      sync_error: null,
    });
    expect(fetchRequest).not.toHaveBeenCalled();
    expect(supabase.from).not.toHaveBeenCalledWith('jumia_product_mappings');
    expect(getValidToken).toHaveBeenCalledTimes(1);
  });

  it('does not advance even an empty listing past an unresolved send', async () => {
    const db = createSupabase();
    const ledger = db.ledger;
    ledger.neq.mockImplementationOnce(() => ledger);
    ledger.limit.mockResolvedValueOnce({
      data: [
        {
          state: 'sending',
          integration_id: 'integration-1',
          shop_id: 'shop-1',
          jumia_order_id: 'order-1',
        },
      ],
      error: null,
    });
    getValidToken.mockResolvedValue('access-token');
    fetchOrders.mockResolvedValue([]);
    const result = await processJumiaIntegration({
      supabase: db as never,
      integration: { ...integration, sync_config: { orders: true } },
      ...syntheticConfig,
    });
    expect(result.errors).toEqual([
      'merchant-1: Order notification pending reconciliation',
    ]);
    expect(db.query.update.mock.calls).toEqual([
      [{ last_sync_at: fetchOrders.mock.calls[0]?.[3] }],
      [{ sync_error: 'Order notification pending reconciliation' }],
    ]);
  });

  it('queues only unmarked manual inserts when all listed orders already exist', async () => {
    const db = createSupabase();
    const cached = ['historical', 'manual', 'sent'].map((id) => ({
      jumia_order_id: id,
      manual_origin: id !== 'historical',
      notification_sent: id === 'sent',
    }));
    db.query.in.mockResolvedValueOnce({ data: cached, error: null });
    fetchOrders.mockResolvedValue(
      cached.map(({ jumia_order_id: id }) => ({
        id,
        number: 1,
        status: 'pending',
        createdAt: '2026-01-01T00:00:00Z',
        totalAmount: { currency: 'NGN', value: 5 },
      }))
    );
    const result = await processJumiaIntegration({
      supabase: db as never,
      integration: { ...integration, sync_config: { orders: true } },
      ordersConfig: {} as never,
      tokenConfig: {} as never,
    });
    expect(result).toEqual({ synced: 3, newOrders: 0, errors: [] });
    expect(db.ledger.upsert).toHaveBeenCalledWith(
      [expect.objectContaining({ jumia_order_id: 'manual' })],
      { onConflict: 'merchant_id,jumia_order_id', ignoreDuplicates: true }
    );
    expect(db.query.upsert).toHaveBeenCalledWith(
      expect.arrayContaining(
        cached.map(({ jumia_order_id }) =>
          expect.objectContaining({ jumia_order_id })
        )
      ),
      { onConflict: 'jumia_order_id' }
    );
  });
  it('rejects stale empty-window commits', async () => {
    const db = createSupabase();
    db.query.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    fetchOrders.mockResolvedValue([]);
    const result = await processJumiaIntegration({
      supabase: db as never,
      integration: {
        ...integration,
        last_sync_at: '2026-04-25T07:00:00Z',
        sync_config: { orders: true },
      },
      ordersConfig: {} as never,
      tokenConfig: {} as never,
    });
    expect(result.errors[0]).toContain('cursor');
    expect(db.query.eq).toHaveBeenCalledWith(
      'last_sync_at',
      '2026-04-25T07:00:00Z'
    );
    expect(db.query.update).toHaveBeenCalledTimes(1);
  });
  it('records a provider failure without throwing from the worker loop', async () => {
    getValidToken.mockRejectedValue(new Error('token unavailable'));
    const result = await processJumiaIntegration({
      supabase: createSupabase() as never,
      integration: { ...integration, sync_config: null },
      ...syntheticConfig,
    });

    expect(result).toEqual({
      synced: 0,
      newOrders: 0,
      errors: ['merchant-1: token unavailable'],
    });
  });
});
