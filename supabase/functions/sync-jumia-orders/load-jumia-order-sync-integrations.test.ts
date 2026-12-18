import { describe, expect, it, vi } from 'vitest';
import { loadJumiaOrderSyncIntegrations } from './load-jumia-order-sync-integrations';

function createQuery(result: {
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
function client(query: ReturnType<typeof createQuery>) {
  const owners = createQuery({
    data: [
      {
        integration_id: row.id,
        merchant_id: row.merchant_id,
        shop_id: row.shop_id,
      },
    ],
    error: null,
  });
  return {
    from: vi.fn((table: string) =>
      table === 'jumia_legacy_edge_owners' ? owners : query
    ),
  };
}

describe('loadJumiaOrderSyncIntegrations', () => {
  it('loads active OAuth integrations and excludes self-authorization rows', async () => {
    const query = createQuery({
      data: [
        row,
        { ...row, shop_id: 'changed' },
        { ...row, sync_config: { orders: 'true' } },
        { ...row, sync_config: null },
      ],
      error: null,
    });
    const supabase = client(query);

    const result = await loadJumiaOrderSyncIntegrations(supabase);

    expect(result).toEqual([row]);
    expect(supabase.from).toHaveBeenCalledWith('marketplace_integrations');
    expect(query.select).toHaveBeenCalledWith(
      'id, merchant_id, shop_id, marketplace_key, access_token, refresh_token, token_expires_at, last_sync_at, sync_config'
    );
    expect(query.eq).toHaveBeenNthCalledWith(1, 'platform', 'jumia');
    expect(query.eq).toHaveBeenNthCalledWith(2, 'is_active', true);
    expect(query.eq).toHaveBeenNthCalledWith(3, 'connection_method', 'oauth');
    expect(query.in).toHaveBeenCalledWith('id', [row.id]);
  });

  it('raises a database error instead of treating a failed lookup as empty', async () => {
    const query = createQuery({
      data: null,
      error: { message: 'temporary database failure' },
    });

    await expect(loadJumiaOrderSyncIntegrations(client(query))).rejects.toThrow(
      'temporary database failure'
    );
  });
});
