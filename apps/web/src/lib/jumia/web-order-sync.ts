import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { JumiaCredentialServiceClient } from '@/lib/supabase/service';
import type { JumiaEnvironment } from './helpers';
import { loadJumiaIntegrationConfig } from './jumia-client-config';
import { syncJumiaOrderIntegrations } from './order-sync-engine';
import { readStockSyncEnabled } from './order-sync-mappers';
import {
  createJumiaWebOrderSyncTransport,
  type JumiaWebOrderSyncTransportPorts,
} from './web-order-sync-transport';

type WebJobScope = { environment: JumiaEnvironment; signal: AbortSignal };

/** No default database, credential, quota, or network implementation. */
export async function runJumiaWebOrderSync(
  { environment, signal }: WebJobScope,
  ports: JumiaWebOrderSyncTransportPorts & {
    supabase: SupabaseClient;
    credentialClient: JumiaCredentialServiceClient;
    oauthClientId: string;
  }
) {
  if (
    (environment !== 'staging' && environment !== 'production') ||
    signal.aborted ||
    !ports.credentialClient ||
    !ports.oauthClientId.trim() ||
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
  const { integrations, result } = await syncJumiaOrderIntegrations(
    ports.supabase,
    async (db, merchantId, integrationId, selected) => {
      if (signal.aborted)
        throw new Error('Order read not attempted: cancelled');
      const selfAuthorized =
        selected.connection_method === 'self_authorization';
      if (selfAuthorized !== Boolean(selected.jumia_authorization_id)) {
        throw new Error('Invalid Jumia connection scope');
      }
      const credential = await loadJumiaIntegrationConfig(
        db,
        merchantId,
        integrationId,
        {
          credentialClient: ports.credentialClient,
        }
      ).catch(() => {
        throw new Error('Jumia order-sync credential unavailable');
      });
      if (
        credential.integrationId !== integrationId ||
        credential.merchantId !== merchantId ||
        credential.shopId !== (selected.shop_id || 'oauth') ||
        credential.countryCode !== (selected.country_code ?? null) ||
        credential.marketplaceKey !== selected.marketplace_key ||
        credential.authorizationId !==
          (selected.jumia_authorization_id ?? undefined) ||
        Boolean(credential.clientId) !== selfAuthorized
      ) {
        throw new Error(
          'Loaded Jumia credential does not match order sync scope'
        );
      }
      return createReadClient({
        ...credential,
        clientId: credential.clientId ?? ports.oauthClientId,
      });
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
