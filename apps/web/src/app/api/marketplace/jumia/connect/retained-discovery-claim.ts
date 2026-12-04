import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { JumiaApiError } from '@/lib/jumia/jumia-api-error';
import {
  claimJumiaSelfAuthorizationDiscovery,
  consumeJumiaSelfAuthorizationDiscovery,
  createJumiaSelfAuthorizationDiscovery,
} from '@/lib/jumia/self-authorization-discovery-store';
import { cleanupJumiaSelectionDiscovery } from './cleanup-jumia-selection-discovery';

/** A two-minute claim alone cannot fence a token POST after its outcome is lost. */
export function bindRetainedDiscoveryClaim(
  supabase: SupabaseClient,
  scope: { discoveryId: string; merchantId: string; clientKeyHash: string },
  claim: { claimToken: string; credentialCiphertext: string }
) {
  let consumeStarted = false;
  return {
    get retired() {
      return consumeStarted;
    },
    async consumeBeforeExchange() {
      if (consumeStarted)
        throw new JumiaApiError(409, 'Jumia discovery is no longer current');
      // If the receipt is lost it is unsafe to re-advertise or release this ID.
      consumeStarted = true;
      const sealed = await consumeJumiaSelfAuthorizationDiscovery(supabase, {
        ...scope,
        claimToken: claim.claimToken,
      });
      if (!sealed || sealed !== claim.credentialCiphertext)
        throw new JumiaApiError(409, 'Jumia discovery is no longer current');
    },
    saveReplacement(credentialCiphertext: string) {
      return createJumiaSelfAuthorizationDiscovery(supabase, {
        merchantId: scope.merchantId,
        clientKeyHash: scope.clientKeyHash,
        credentialCiphertext,
      });
    },
    async cleanupCompleted(replacementId: string) {
      // Partial or failed selections retain this record for the merchant.
      // Completed cleanup is best-effort; an unclaimed record expires by TTL.
      const replacement = { ...scope, discoveryId: replacementId };
      try {
        const row = await claimJumiaSelfAuthorizationDiscovery(
          supabase,
          replacement
        );
        if (row)
          await cleanupJumiaSelectionDiscovery({
            supabase,
            ...replacement,
            claimToken: row.claimToken,
            discoveryComplete: true,
          });
      } catch {
        // Do not turn an already-persisted connection into a failed connect.
      }
    },
  };
}
