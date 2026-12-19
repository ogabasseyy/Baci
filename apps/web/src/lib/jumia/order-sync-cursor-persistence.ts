import type { SupabaseClient } from '@supabase/supabase-js';
import type { MarketplaceIntegrationRow } from './order-sync-mappers';
import type { SyncUpdatePayload } from './sync-jumia-order-integration';

/** Retain diagnostics without saving or logging upstream response bodies. */
export function listingFailure(error: unknown): string {
  if (!(error instanceof Error)) return 'Jumia listing failed';
  const missingPage =
    'getAllOrders: API returned isLastPage=false but no nextToken — aborting';
  if (error.message === missingPage) return missingPage;
  const status = /^Jumia API (?:error: |Error \()([45]\d\d)\b/.exec(
    error.message
  );
  return status ? `Jumia API error: ${status[1]}` : 'Jumia listing failed';
}

export async function persistCursor(
  db: SupabaseClient,
  row: MarketplaceIntegrationRow,
  patch: SyncUpdatePayload | { last_sync_at: string } | { sync_error: string }
) {
  let write = db
    .from('marketplace_integrations')
    .update(patch)
    .eq('id', row.id)
    .eq('merchant_id', row.merchant_id)
    .eq('platform', 'jumia')
    .eq('is_active', true)
    .eq('sync_config', JSON.stringify(row.sync_config));
  for (const key of [
    'last_sync_at',
    'shop_id',
    'connection_method',
    'jumia_authorization_id',
    'country_code',
    'marketplace_key',
  ] as const) {
    const value = row[key];
    write = value == null ? write.is(key, null) : write.eq(key, value);
  }
  const { data, error } = await write.select('id').maybeSingle();
  if (error || data?.id !== row.id)
    throw new Error(
      `Failed to update Jumia sync cursor: ${error?.message ?? 'write not confirmed'}`
    );
}
