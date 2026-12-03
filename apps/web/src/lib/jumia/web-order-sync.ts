import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { JumiaEnvironment } from './helpers';
import { syncJumiaOrderIntegrations } from './order-sync-engine';
import { readStockSyncEnabled } from './order-sync-mappers';
import {
  createJumiaOrderNotifier,
  type JumiaMerchantNotificationSender,
} from './order-sync-operations';
import type {
  JumiaWebOrderCredential,
  JumiaWebOrderCredentialScope,
} from './web-order-sync-credential';
import {
  getWebOrderSyncShop,
  type SelectActiveJumiaOrderIntegrations,
  selectWebOrderSyncRows,
} from './web-order-sync-selection';
import {
  createJumiaWebOrderSyncTransport,
  type JumiaWebOrderSyncTransportPorts,
} from './web-order-sync-transport';

type WebJobScope = { environment: JumiaEnvironment; signal: AbortSignal };

/** No default database, credential, quota, or network implementation. */
export async function runJumiaWebOrderSync(
  { environment, signal }: WebJobScope,
  ports: JumiaWebOrderSyncTransportPorts & {
    selectActiveIntegrations: SelectActiveJumiaOrderIntegrations;
    // Remaining order/cache/notification work still uses this client.
    supabase: SupabaseClient;
    loadCredential: (
      scope: JumiaWebOrderCredentialScope,
      signal: AbortSignal
    ) => Promise<JumiaWebOrderCredential | null>;
    sendNotification: JumiaMerchantNotificationSender;
  }
) {
  if (
    (environment !== 'staging' && environment !== 'production') ||
    signal.aborted ||
    typeof ports.selectActiveIntegrations !== 'function' ||
    typeof ports.loadCredential !== 'function' ||
    typeof ports.sendNotification !== 'function' ||
    typeof ports.prepareOAuthRefresh !== 'function' ||
    typeof ports.reserveVendorSlot !== 'function' ||
    typeof ports.sendVendorRead !== 'function' ||
    typeof ports.sendTokenRefresh !== 'function'
  ) {
    throw new Error('Jumia Web order sync is unavailable');
  }
  const createReadClient = createJumiaWebOrderSyncTransport(
    environment,
    signal,
    ports
  );
  let selected: Awaited<ReturnType<typeof selectWebOrderSyncRows>>;
  try {
    selected = await selectWebOrderSyncRows(
      ports.selectActiveIntegrations,
      environment,
      signal
    );
  } catch {
    if (signal.aborted) return { failed: true, stockHeld: 0 };
    throw new Error('Jumia Web order selection unavailable');
  }
  const { integrations, result } = await syncJumiaOrderIntegrations(
    ports.supabase,
    {
      selected,
      signal,
      notifySyncedJumiaOrder: createJumiaOrderNotifier(ports.sendNotification),
      createClient: async (_db, merchantId, integrationId, selected) => {
        if (signal.aborted)
          throw new Error('Order read not attempted: cancelled');
        const shopId = getWebOrderSyncShop(selected);
        if (shopId === null) {
          throw new Error('Invalid Jumia connection scope');
        }
        const scope: JumiaWebOrderCredentialScope = Object.freeze({
          merchantId,
          integrationId,
          shopId,
          countryCode: selected.country_code ?? null,
          marketplaceKey: selected.marketplace_key ?? null,
          authorizationId: selected.jumia_authorization_id ?? null,
          environment,
        });
        const credential = await ports
          .loadCredential(scope, signal)
          .catch(() => {
            throw new Error('Jumia order-sync credential unavailable');
          });
        if (
          !credential?.scope ||
          !credential.version?.trim() ||
          credential.scope.integrationId !== scope.integrationId ||
          credential.scope.merchantId !== scope.merchantId ||
          credential.scope.shopId !== scope.shopId ||
          credential.scope.countryCode !== scope.countryCode ||
          credential.scope.marketplaceKey !== scope.marketplaceKey ||
          credential.scope.authorizationId !== scope.authorizationId ||
          credential.scope.environment !== scope.environment
        ) {
          throw new Error(
            'Loaded Jumia credential does not match order sync scope'
          );
        }
        return createReadClient({ ...credential, scope });
      },
    }
  );

  // OAuth stock is retained in Edge; self-authorized stock is retained in
  // the direct VPS worker. Neither can be retired using this order-only job.
  // No stock mutation can run without a durable ambiguous-attempt fence.
  const stockHeld = integrations.filter((integration) =>
    readStockSyncEnabled(integration.sync_config)
  ).length;
  return { failed: signal.aborted || result.errors.length > 0, stockHeld };
}
