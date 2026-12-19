import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';

const mocks = vi.hoisted(() => ({
  getAllOrders: vi.fn(),
  getOrderItems: vi.fn(),
  notifyJumiaOrder: vi.fn(),
}));

vi.mock('@/lib/jumia/orders', () => ({
  getAllOrders: mocks.getAllOrders,
  getOrderItems: mocks.getOrderItems,
}));

vi.mock('@/lib/expo-push', () => ({
  notifyJumiaOrder: mocks.notifyJumiaOrder,
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import { syncJumiaManualOrders } from './sync-jumia-manual-orders';

const jumiaClient = {
  shopId: 'shop-1',
  countryCode: 'NG',
  marketplaceKey: 'Jumia Nigeria',
};

function scopeQuery(
  rows: Array<{ marketplace_key: string | null }>,
  scopeError: { message: string } | null = null
) {
  const result = Promise.resolve({ data: rows, error: scopeError });
  const query: Record<string, unknown> = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    or: vi.fn(() => result),
    // biome-ignore lint/suspicious/noThenProperty: Supabase query mocks are intentionally thenable.
    then: (resolve: (value: unknown) => unknown) => result.then(resolve),
    update: vi.fn(() => query),
  };
  return query;
}

function supabaseMock(options: {
  scopeRows: Array<{ marketplace_key: string | null }>;
  scopeError?: { message: string } | null;
  upserted: Record<string, unknown>[];
  writeError?: boolean;
  refreshed?: Record<string, unknown>[];
  integrationUpdates?: Record<string, unknown>[];
}) {
  const integrationUpdates = options.integrationUpdates ?? [];
  return {
    from: vi.fn((table: string) => {
      if (table === 'marketplace_integrations') {
        const query = scopeQuery(options.scopeRows, options.scopeError);
        query.update = vi.fn((payload: Record<string, unknown>) => {
          integrationUpdates.push(payload);
          return query;
        });
        return query;
      }
      if (table === 'jumia_orders') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi
            .fn()
            .mockResolvedValue({ data: { id: 'id' }, error: null }),
          upsert: vi.fn((payload: Record<string, unknown>) => {
            options.upserted.push(payload);
            return {
              select: () => ({
                maybeSingle: async () =>
                  options.writeError
                    ? { data: null, error: { message: 'failed' } }
                    : {
                        data: options.refreshed ? null : { id: 'id' },
                        error: null,
                      },
              }),
            };
          }),
          update(payload: Record<string, unknown>) {
            options.refreshed?.push(payload);
            return this;
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };
}

const providerOrder = {
  id: 'order-1',
  number: '1001',
  status: 'pending',
  totalAmount: { value: 5000, currency: 'NGN' },
  createdAt: '2026-09-20T10:00:00Z',
  shippingAddress: { firstName: 'Ada', lastName: 'Lovelace', phone: '0801' },
};

describe('syncJumiaManualOrders', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAllOrders.mockResolvedValue([providerOrder]);
    mocks.getOrderItems.mockResolvedValue({ items: [] });
    mocks.notifyJumiaOrder.mockResolvedValue(undefined);
  });

  it('stamps the selected key when the shop scope is unambiguous', async () => {
    const upserted: Record<string, unknown>[] = [];
    const supabase = supabaseMock({
      scopeRows: [{ marketplace_key: 'Jumia Nigeria' }],
      upserted,
    });

    const result = await syncJumiaManualOrders({
      supabase: supabase as never,
      merchantId: 'merchant-1',
      integrationId: 'integration-1',
      jumiaClient: jumiaClient as never,
    });

    expect(result).toEqual({ synced: 1, newOrders: 1 });
    expect(upserted).toHaveLength(1);
    expect(upserted[0]?.marketplace_key).toBe('Jumia Nigeria');
    expect(upserted[0]).not.toHaveProperty('notification_sent');
    expect(upserted[0]).toHaveProperty('manual_origin', true);
    expect(mocks.notifyJumiaOrder).not.toHaveBeenCalled();
  });

  it('refreshes a concurrent insert without rewriting origin or sent state', async () => {
    const refreshed: Record<string, unknown>[] = [];
    const supabase = supabaseMock({ scopeRows: [], upserted: [], refreshed });
    const result = await syncJumiaManualOrders({
      supabase: supabase as never,
      merchantId: 'merchant-1',
      integrationId: 'integration-1',
      jumiaClient: jumiaClient as never,
    });
    expect(result).toEqual({ synced: 1, newOrders: 0 });
    expect(refreshed).toHaveLength(1);
    expect(refreshed[0]).not.toHaveProperty('manual_origin');
    expect(refreshed[0]).not.toHaveProperty('notification_sent');
  });
  it('keeps the neutral key when the shop scope is ambiguous', async () => {
    const upserted: Record<string, unknown>[] = [];
    const supabase = supabaseMock({
      scopeRows: [
        { marketplace_key: 'Jumia Nigeria' },
        { marketplace_key: 'Jumia Ghana' },
      ],
      upserted,
    });

    const result = await syncJumiaManualOrders({
      supabase: supabase as never,
      merchantId: 'merchant-1',
      integrationId: 'integration-1',
      jumiaClient: jumiaClient as never,
    });

    expect(result).toEqual({ synced: 1, newOrders: 1 });
    expect(upserted).toHaveLength(1);
    expect(upserted[0]?.marketplace_key).toBe('default');
  });

  it.each([
    'item',
    'write',
    'success',
  ])('never touches scheduler state on %s', async (mode) => {
    const integrationUpdates: Record<string, unknown>[] = [];
    const supabase = supabaseMock({
      scopeRows: [],
      upserted: [],
      integrationUpdates,
      writeError: mode === 'write',
    });
    if (mode === 'item')
      mocks.getOrderItems.mockRejectedValueOnce(new Error('failed'));
    const request = syncJumiaManualOrders({
      supabase: supabase as never,
      merchantId: 'merchant-1',
      integrationId: 'integration-1',
      jumiaClient: jumiaClient as never,
    });
    if (mode === 'success')
      await expect(request).resolves.toEqual({ synced: 1, newOrders: 1 });
    else await expect(request).rejects.toThrow();
    expect(integrationUpdates).toEqual([]);
    expect(mocks.notifyJumiaOrder).not.toHaveBeenCalled();
  });
  it('returns zeros when the provider has no orders', async () => {
    mocks.getAllOrders.mockResolvedValue([]);
    const upserted: Record<string, unknown>[] = [];
    const supabase = supabaseMock({
      scopeRows: [{ marketplace_key: 'Jumia Nigeria' }],
      upserted,
    });

    const result = await syncJumiaManualOrders({
      supabase: supabase as never,
      merchantId: 'merchant-1',
      integrationId: 'integration-1',
      jumiaClient: jumiaClient as never,
    });

    expect(result).toEqual({ synced: 0, newOrders: 0 });
    expect(upserted).toHaveLength(0);
  });

  it.each([
    new JumiaRetainedTransportError({ phase: 'not-sent', reason: 'admission' }),
    new JumiaRetainedTransportError({
      phase: 'attempted',
      reason: 'transport',
    }),
  ])('does not move the sync timestamp on retained item failure: $reason', async (failure) => {
    const upserted: Record<string, unknown>[] = [];
    const integrationUpdates: Record<string, unknown>[] = [];
    const supabase = supabaseMock({
      scopeRows: [{ marketplace_key: 'Jumia Nigeria' }],
      upserted,
      integrationUpdates,
    });
    mocks.getOrderItems.mockRejectedValueOnce(failure);

    await expect(
      syncJumiaManualOrders({
        supabase: supabase as never,
        merchantId: 'merchant-1',
        integrationId: 'integration-1',
        jumiaClient: jumiaClient as never,
      })
    ).rejects.toBe(failure);

    expect(upserted).toHaveLength(0);
    expect(integrationUpdates).toHaveLength(0);
    expect(mocks.notifyJumiaOrder).not.toHaveBeenCalled();
  });

  it('aborts before fetching when the scope lookup fails', async () => {
    const upserted: Record<string, unknown>[] = [];
    const integrationUpdates: Record<string, unknown>[] = [];
    const supabase = supabaseMock({
      scopeRows: [],
      scopeError: { message: 'connection reset' },
      upserted,
      integrationUpdates,
    });

    await expect(
      syncJumiaManualOrders({
        supabase: supabase as never,
        merchantId: 'merchant-1',
        integrationId: 'integration-1',
        jumiaClient: jumiaClient as never,
      })
    ).rejects.toThrow('Failed to resolve Jumia shop marketplace scope');

    expect(mocks.getAllOrders).not.toHaveBeenCalled();
    expect(upserted).toHaveLength(0);
    expect(integrationUpdates).toHaveLength(0);
  });

  it('keeps the shop-wide scope count for OAuth integrations', async () => {
    const upserted: Record<string, unknown>[] = [];
    const supabase = supabaseMock({
      scopeRows: [{ marketplace_key: 'oauth' }],
      upserted,
    });

    const result = await syncJumiaManualOrders({
      supabase: supabase as never,
      merchantId: 'merchant-1',
      integrationId: 'integration-1',
      jumiaClient: { ...jumiaClient, marketplaceKey: 'oauth' } as never,
    });

    expect(result).toEqual({ synced: 1, newOrders: 1 });
    expect(upserted[0]?.marketplace_key).toBe('oauth');
  });
});
