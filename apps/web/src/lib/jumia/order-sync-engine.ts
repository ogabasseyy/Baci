import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import {
  JUMIA_EXTERNAL_SOURCE,
  type MarketplaceIntegrationRow,
} from './order-sync-mappers';
import {
  buildExistingJumiaCacheEntry,
  buildSyncedJumiaCacheRow,
  loadExistingCanonicalOrders,
  loadExistingJumiaOrders,
  upsertCanonicalOrder,
} from './order-sync-operations';
import type { JumiaOrderSyncResult } from './order-sync-result';
import { getAllOrders, getOrderItems } from './orders';
import { selectJumiaOrderSyncIntegrations } from './select-jumia-order-sync-integrations';
import {
  JumiaSyncCursorUpdateError,
  type SyncJumiaOrderIntegrationDependencies,
  syncJumiaOrderIntegration,
} from './sync-jumia-order-integration';

export const JUMIA_ORDER_SYNC_ROUTE = 'jumia/order-sync';

async function discoverLegacyIntegrations(
  supabase: SupabaseClient,
  signal?: AbortSignal
) {
  const discovery = supabase
    .from('marketplace_integrations')
    .select(
      'id, merchant_id, shop_id, country_code, marketplace_key, connection_method, jumia_authorization_id, last_sync_at, sync_config'
    )
    .eq('platform', JUMIA_EXTERNAL_SOURCE)
    .eq('is_active', true);
  return await (signal ? discovery.abortSignal(signal) : discovery);
}

/** Shared order-only engine. Each scheduler supplies provider and notification ports. */
export async function syncJumiaOrderIntegrations(
  supabase: SupabaseClient,
  ports: Pick<
    SyncJumiaOrderIntegrationDependencies,
    'createClient' | 'notifySyncedJumiaOrder'
  > & {
    signal?: AbortSignal;
    selected?: {
      rows: MarketplaceIntegrationRow[];
      commit: NonNullable<
        SyncJumiaOrderIntegrationDependencies['commitSelectedCursor']
      >;
    };
  }
) {
  const { createClient, notifySyncedJumiaOrder, signal } = ports;
  const result: JumiaOrderSyncResult = {
    integrations: 0,
    synced: 0,
    canonicalCreated: 0,
    canonicalUpdated: 0,
    notified: 0,
    stockUpdated: 0,
    orderErrors: 0,
    errors: [],
  };
  const { data, error } = ports.selected
    ? { data: ports.selected.rows, error: null }
    : await discoverLegacyIntegrations(supabase, signal);

  if (signal?.aborted) return { integrations: [], result };

  if (error)
    throw new Error(`Failed to load Jumia integrations: ${error.message}`);

  const integrations = (data || []) as MarketplaceIntegrationRow[];
  result.integrations = integrations.length;
  const dependencies = {
    commitSelectedCursor: ports.selected?.commit,
    createClient,
    getAllOrders,
    getOrderItems,
    buildExistingJumiaCacheEntry,
    buildSyncedJumiaCacheRow,
    loadExistingCanonicalOrders,
    loadExistingJumiaOrders,
    notifySyncedJumiaOrder,
    upsertCanonicalOrder,
  } satisfies SyncJumiaOrderIntegrationDependencies;

  for (const integration of selectJumiaOrderSyncIntegrations(integrations)) {
    if (signal?.aborted) break;
    try {
      await syncJumiaOrderIntegration(
        supabase,
        integration,
        result,
        dependencies,
        signal
      );
    } catch (error) {
      // Cancellation is not an integration failure to stamp on the row.
      if (signal?.aborted) break;
      const message = error instanceof Error ? error.message : 'Unknown error';
      result.errors.push(`${integration.merchant_id}: ${message}`);
      logger.error({
        message: 'Jumia order sync failed',
        error,
        integrationId: integration.id,
        merchant_id: integration.merchant_id,
        route: JUMIA_ORDER_SYNC_ROUTE,
        sync_error: message,
      });
      if (ports.selected) {
        // An unconfirmed cursor write can already have committed. Never
        // retry it as an error stamp or fall back to a generic table update.
        if (!(error instanceof JumiaSyncCursorUpdateError)) {
          await ports.selected.commit(integration, { sync_error: message });
        }
        continue;
      }
      const syncErrorPatch =
        error instanceof JumiaSyncCursorUpdateError
          ? { ...error.syncUpdate, sync_error: message }
          : { sync_error: message };
      const { error: syncErrorUpdateError } = await supabase
        .from('marketplace_integrations')
        .update(syncErrorPatch)
        .eq('id', integration.id);
      if (syncErrorUpdateError) {
        const syncErrorMessage = `Failed to persist Jumia sync error for ${integration.merchant_id}: ${syncErrorUpdateError.message}`;
        result.errors.push(syncErrorMessage);
        logger.error({
          message: 'Failed to persist Jumia sync error',
          error: syncErrorUpdateError,
          integrationId: integration.id,
          merchant_id: integration.merchant_id,
          route: JUMIA_ORDER_SYNC_ROUTE,
          sync_error_update_error: syncErrorUpdateError.message,
        });
      }
    }
  }
  return { integrations, result };
}
