import { describe, expect, it, vi } from 'vitest';
import { loadJumiaOrderSyncIntegrations } from './load-jumia-order-sync-integrations';

function createQuery(result: {
  count: number | null;
  data: unknown[] | null;
  error: { message: string } | null;
}) {
  const query = Object.assign(Promise.resolve(result), {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    in: vi.fn(() => query),
  });
  return query;
}

const row = {
  id: 'integration-1',
  merchant_id: 'merchant',
  shop_id: 'shop',
  sync_config: { orders: true },
};
const owner = {
  integration_id: row.id,
  merchant_id: row.merchant_id,
  shop_id: row.shop_id,
};

function client(
  query: ReturnType<typeof createQuery>,
  owners = createQuery({ count: 1, data: [owner], error: null })
) {
  return {
    from: vi.fn((table: string) =>
      table === 'jumia_legacy_edge_owners' ? owners : query
    ),
  };
}

describe('loadJumiaOrderSyncIntegrations', () => {
  it('loads active OAuth integrations and excludes self-authorization rows', async () => {
    const query = createQuery({
      count: 4,
      data: [
        row,
        { ...row, shop_id: 'changed' },
        { ...row, sync_config: { orders: 'true' } },
        { ...row, sync_config: null },
      ],
      error: null,
    });
    const owners = createQuery({ count: 1, data: [owner], error: null });
    const supabase = client(query, owners);

    const result = await loadJumiaOrderSyncIntegrations(supabase);

    expect(result).toEqual([row]);
    expect(supabase.from).toHaveBeenCalledWith('marketplace_integrations');
    expect(owners.select).toHaveBeenCalledWith(
      'integration_id, merchant_id, shop_id',
      { count: 'exact' }
    );
    expect(query.select).toHaveBeenCalledWith(
      'id, merchant_id, shop_id, marketplace_key, access_token, refresh_token, token_expires_at, last_sync_at, sync_config',
      { count: 'exact' }
    );
    expect(query.eq).toHaveBeenNthCalledWith(1, 'platform', 'jumia');
    expect(query.eq).toHaveBeenNthCalledWith(2, 'is_active', true);
    expect(query.eq).toHaveBeenNthCalledWith(3, 'connection_method', 'oauth');
    expect(query.in).toHaveBeenCalledWith('id', [row.id]);
  });

  it('raises a database error instead of treating a failed lookup as empty', async () => {
    const query = createQuery({
      count: null,
      data: null,
      error: { message: 'temporary database failure' },
    });

    await expect(loadJumiaOrderSyncIntegrations(client(query))).rejects.toThrow(
      'temporary database failure'
    );
  });

  it('accepts a confirmed empty owner inventory without looking up integrations', async () => {
    const supabase = client(
      createQuery({ count: 1, data: [row], error: null }),
      createQuery({ count: 0, data: [], error: null })
    );

    await expect(loadJumiaOrderSyncIntegrations(supabase)).resolves.toEqual([]);

    expect(supabase.from).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: 'null', data: null, count: 0 },
    { name: 'uncounted', data: [owner], count: null },
    { name: 'truncated', data: [owner], count: 2 },
  ])('rejects $name owner inventory before looking up any integration', async ({
    data,
    count,
  }) => {
    const supabase = client(
      createQuery({ count: 1, data: [row], error: null }),
      createQuery({ count, data, error: null })
    );

    await expect(loadJumiaOrderSyncIntegrations(supabase)).rejects.toThrow(
      'Scheduler ownership'
    );

    expect(supabase.from).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: 'null', data: null, count: 0 },
    { name: 'uncounted', data: [row], count: null },
    { name: 'truncated', data: [row], count: 2 },
  ])('rejects $name integration inventory without admitting any rows', async ({
    data,
    count,
  }) => {
    const query = createQuery({ count, data, error: null });

    await expect(loadJumiaOrderSyncIntegrations(client(query))).rejects.toThrow(
      'Integration inventory'
    );
  });
});
