export const JUMIA_INTEGRATION_COLUMNS =
  'id, merchant_id, shop_id, marketplace_key, access_token, refresh_token, token_expires_at, last_sync_at, sync_config';

export interface JumiaOrderSyncIntegration {
  id: string;
  merchant_id: string;
  shop_id: string;
  marketplace_key: string | null;
  access_token: string | null;
  refresh_token: string;
  token_expires_at: string | null;
  last_sync_at: string | null;
  sync_config: {
    stock?: boolean;
    products?: boolean;
    orders?: boolean;
  } | null;
}

type IntegrationQuery = {
  eq(column: string, value: unknown): IntegrationQuery;
  in(column: string, values: string[]): IntegrationQuery;
  then: PromiseLike<{
    data: unknown[] | null;
    error: { message: string } | null;
  }>['then'];
};

type SupabaseIntegrationClient = {
  from(table: string): { select(columns: string): IntegrationQuery };
};

/** Load active OAuth integrations owned by the legacy edge worker. */
export async function loadJumiaOrderSyncIntegrations(
  supabase: SupabaseIntegrationClient
): Promise<JumiaOrderSyncIntegration[]> {
  const owners = await supabase
    .from('jumia_legacy_edge_owners')
    .select('integration_id, merchant_id, shop_id');
  if (owners.error) throw new Error('Scheduler ownership unavailable');
  const rows = (owners.data ?? []) as {
    integration_id: string;
    merchant_id: string;
    shop_id: string;
  }[];
  if (!rows.length) return [];
  const authorized = new Map(rows.map((row) => [row.integration_id, row]));
  const integrations: JumiaOrderSyncIntegration[] = [];
  for (let start = 0; start < rows.length; start += 100) {
    const { data, error } = await supabase
      .from('marketplace_integrations')
      .select(JUMIA_INTEGRATION_COLUMNS)
      .eq('platform', 'jumia')
      .eq('is_active', true)
      .eq('connection_method', 'oauth')
      .in(
        'id',
        rows.slice(start, start + 100).map((row) => row.integration_id)
      );

    if (error) {
      throw new Error(`Database error: ${error.message}`);
    }

    for (const integration of (data ?? []) as JumiaOrderSyncIntegration[]) {
      const owner = authorized.get(integration.id);
      if (
        owner &&
        integration.sync_config?.orders === true &&
        owner.merchant_id === integration.merchant_id &&
        owner.shop_id === integration.shop_id
      )
        integrations.push(integration);
    }
  }
  return integrations;
}
