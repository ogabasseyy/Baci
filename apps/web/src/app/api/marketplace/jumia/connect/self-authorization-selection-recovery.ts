import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { findJumiaAuthorizationMetadata } from '@/lib/jumia/find-jumia-authorization-metadata';
import { JumiaApiError } from '@/lib/jumia/jumia-api-error';
import { cleanupJumiaSelectionDiscovery } from './cleanup-jumia-selection-discovery';
import { setJumiaDiscoveryRecoveryHeader } from './jumia-discovery-recovery-response';
import { releaseJumiaDiscoveryClaim } from './release-jumia-discovery-claim';

type RetainedClaimRecovery = Readonly<{
  retired: boolean;
  cleanupCompleted(replacementId: string): Promise<void>;
}>;

export function createJumiaSelectionRecovery({
  supabase,
  discoveryId,
  merchantId,
  clientKeyHash,
  claimToken,
  retainedClaim,
}: {
  supabase: SupabaseClient;
  discoveryId: string;
  merchantId: string;
  clientKeyHash: string;
  claimToken: string;
  retainedClaim?: RetainedClaimRecovery;
}) {
  const claim = { supabase, discoveryId, merchantId, claimToken };
  return {
    async complete(response: NextResponse, replacementId?: string) {
      if (
        retainedClaim?.retired &&
        response.ok &&
        response.headers.get('x-jumia-discovery-complete') === 'false'
      ) {
        // The write receipt may include an unlinked grant. Check active links
        // using the same lookup as the pre-exchange gate before offering resume.
        const hasActiveGrant = await findJumiaAuthorizationMetadata({
          clientKeyHash,
          merchantId,
          requireValidRows: true,
          supabase,
        })
          .then((rows) => rows.length > 0)
          .catch(() => null);
        if (hasActiveGrant !== false) {
          // Keep the sealed replacement for reconciliation, not for retry.
          return NextResponse.json(
            {
              ...(await response.json()),
              error: hasActiveGrant
                ? 'The selected Jumia shops were saved, but connecting the remaining shops is unavailable with the stored authorization.'
                : 'The shop selection was saved, but we could not confirm whether the remaining shops can be connected.',
              retryable: false,
            },
            { status: hasActiveGrant ? 409 : 503, headers: response.headers }
          );
        }
      }
      const discoveryComplete = setJumiaDiscoveryRecoveryHeader(
        response,
        replacementId
      );
      if (retainedClaim?.retired) {
        if (response.ok && discoveryComplete && replacementId)
          await retainedClaim.cleanupCompleted(replacementId);
        return response;
      }
      if (!response.ok) {
        await releaseJumiaDiscoveryClaim(claim);
        return response;
      }
      await cleanupJumiaSelectionDiscovery({
        ...claim,
        clientKeyHash,
        discoveryComplete,
      });
      return response;
    },
    async recover(error: unknown, replacementId?: string) {
      if (!retainedClaim?.retired) await releaseJumiaDiscoveryClaim(claim);
      if (!retainedClaim || !replacementId) throw error;
      const response = NextResponse.json(
        {
          error:
            error instanceof JumiaApiError
              ? error.message
              : 'Jumia shop connection failed',
        },
        { status: error instanceof JumiaApiError ? error.status : 502 }
      );
      setJumiaDiscoveryRecoveryHeader(response, replacementId);
      return response;
    },
  };
}
