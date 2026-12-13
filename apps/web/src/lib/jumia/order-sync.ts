import type { SupabaseClient } from '@supabase/supabase-js';
import { notifyMerchant } from '@/lib/expo-push';
import { JumiaClient } from '@/lib/jumia/client';
import type { JumiaOrderSyncResult } from '@/lib/jumia/order-sync-result';
import { logger } from '@/lib/logger';
import type { JumiaCredentialServiceClient } from '@/lib/supabase/service';
import {
  JUMIA_ORDER_SYNC_ROUTE,
  syncJumiaOrderIntegrations,
} from './order-sync-engine';
import { readStockSyncEnabled } from './order-sync-mappers';
import { createJumiaOrderNotifier } from './order-sync-operations';
import { getJumiaShopNonDefaultMarketplaceKeys } from './shop-marketplace-scope';
import { syncJumiaStockForIntegration } from './sync-jumia-stock-integration';

export async function syncJumiaOrdersForActiveIntegrations(
  supabase: SupabaseClient,
  options?: { credentialClient?: JumiaCredentialServiceClient }
): Promise<JumiaOrderSyncResult> {
  // Ciphertext grant reads must travel on the restricted credential client,
  // never the generic worker database client.
  const credentialClient = options?.credentialClient;
  const { integrations, result } = await syncJumiaOrderIntegrations(supabase, {
    notifySyncedJumiaOrder: createJumiaOrderNotifier(notifyMerchant),
    createClient: (db, merchantId, integrationId) =>
      credentialClient
        ? JumiaClient.forIntegration(db, merchantId, integrationId, {
            credentialClient,
          })
        : JumiaClient.forIntegration(db, merchantId, integrationId),
  });

  // OAuth integrations keep automatic stock sync in the legacy edge
  // worker. Self-authorized integrations are excluded there, so the VPS
  // loop pushes their stock here. Multi-marketplace shops fail closed:
  // the stock feed has no business-client selector.
  for (const integration of integrations) {
    if (integration.connection_method !== 'self_authorization') continue;
    if (!readStockSyncEnabled(integration.sync_config)) continue;
    if (!integration.shop_id) continue;
    try {
      const shopKeys = await getJumiaShopNonDefaultMarketplaceKeys(
        supabase,
        integration.merchant_id,
        integration.shop_id
      );
      if (!(shopKeys instanceof Set)) {
        const message = `Failed to resolve Jumia stock scope for ${integration.merchant_id}: ${shopKeys.message}`;
        result.errors.push(message);
        logger.error({
          message: 'Failed to resolve Jumia stock scope',
          error: shopKeys.message,
          integrationId: integration.id,
          merchant_id: integration.merchant_id,
          route: JUMIA_ORDER_SYNC_ROUTE,
        });
        continue;
      }
      if (shopKeys.size > 1) {
        logger.info({
          message: 'Skipping Jumia stock sync for ambiguous shop scope',
          integrationId: integration.id,
          merchant_id: integration.merchant_id,
          route: JUMIA_ORDER_SYNC_ROUTE,
        });
        continue;
      }
      const stock = await syncJumiaStockForIntegration({
        supabase,
        merchantId: integration.merchant_id,
        integrationId: integration.id,
        ...(credentialClient ? { credentialClient } : {}),
      });
      result.stockUpdated += stock.updated;
      if (stock.trackingFailures > 0) {
        // The feed was accepted but per-mapping tracking did not advance,
        // so the same feed would resubmit on the next run. Surface it as a
        // sync error instead of reporting a clean run.
        const message = `${integration.merchant_id}/stock: ${stock.trackingFailures} mapping(s) failed to record the stock sync`;
        result.errors.push(message);
        logger.error({
          message: 'Jumia stock tracking update failed',
          error: message,
          integrationId: integration.id,
          merchant_id: integration.merchant_id,
          route: JUMIA_ORDER_SYNC_ROUTE,
        });
      }
      if (stock.reconciliationFailures > 0) {
        // A rejected feed's cursor was not reset, so delta detection keeps
        // skipping the stale stock. Surface it as a sync error instead of
        // reporting a clean run while Jumia retains stale inventory.
        const message = `${integration.merchant_id}/stock: ${stock.reconciliationFailures} mapping(s) failed to reconcile stock feeds`;
        result.errors.push(message);
        logger.error({
          message: 'Jumia stock feed reconciliation failed',
          error: message,
          integrationId: integration.id,
          merchant_id: integration.merchant_id,
          route: JUMIA_ORDER_SYNC_ROUTE,
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      result.errors.push(`${integration.merchant_id}/stock: ${message}`);
      logger.error({
        message: 'Jumia stock sync failed',
        error,
        integrationId: integration.id,
        merchant_id: integration.merchant_id,
        route: JUMIA_ORDER_SYNC_ROUTE,
        sync_error: message,
      });
    }
  }

  return result;
}
