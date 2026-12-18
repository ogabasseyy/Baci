import type { SupabaseClient } from '@supabase/supabase-js';
import { notifyMerchant } from '@/lib/expo-push';
import { JumiaClient } from '@/lib/jumia/client';
import type { JumiaOrderSyncResult } from '@/lib/jumia/order-sync-result';
import type { JumiaCredentialServiceClient } from '@/lib/supabase/service';
import { syncJumiaOrderIntegrations } from './order-sync-engine';
import { createJumiaOrderNotifier } from './order-sync-operations';
import { createVpsOrderSend } from './vps-order-send';

export async function syncJumiaOrdersForActiveIntegrations(
  supabase: SupabaseClient,
  options?: { credentialClient?: JumiaCredentialServiceClient }
): Promise<JumiaOrderSyncResult> {
  // Ciphertext grant reads must travel on the restricted credential client,
  // never the generic worker database client.
  const credentialClient = options?.credentialClient;
  const { result } = await syncJumiaOrderIntegrations(supabase, {
    notifySyncedJumiaOrder: createJumiaOrderNotifier(notifyMerchant),
    createClient: (db, merchantId, integrationId, row) =>
      JumiaClient.forIntegration(db, merchantId, integrationId, {
        credentialClient,
        vpsOrderSend: createVpsOrderSend(db, row),
      }),
  });

  return result;
}
