import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import type { z } from 'zod';
import { jumiaAuthorizationCrypto } from '@/lib/jumia/authorization-crypto';
import { findJumiaAuthorizationMetadata } from '@/lib/jumia/find-jumia-authorization-metadata';
import { JumiaApiError } from '@/lib/jumia/jumia-api-error';
import type { RetainedSelfAuthorizationOperations } from '@/lib/jumia/self-authorization';
import {
  claimJumiaSelfAuthorizationDiscovery,
  createJumiaSelfAuthorizationDiscovery,
  preserveJumiaSelfAuthorizationDiscoveryAfterRotation,
} from '@/lib/jumia/self-authorization-discovery-store';
import type {
  jumiaSelfAuthorizationDiscoverySchema,
  jumiaSelfAuthorizationSelectionSchema,
} from '@/schemas/jumia/self-authorization';
import { claimJumiaDiscoveryCredentials } from './claim-jumia-discovery-credentials';
import { cleanupJumiaSelectionDiscovery } from './cleanup-jumia-selection-discovery';
import { setJumiaDiscoveryRecoveryHeader } from './jumia-discovery-recovery-response';
import { loadExistingJumiaShopIdsOrResponse } from './load-existing-jumia-shop-ids';
import { persistJumiaSelectionRotation } from './persist-jumia-selection-rotation';
import { releaseJumiaDiscoveryClaim } from './release-jumia-discovery-claim';
import { bindRetainedDiscoveryClaim } from './retained-discovery-claim';
import { jumiaSelfAuthorizationHandler } from './self-authorization-handler';
import { validateJumiaSelfAuthorizationForConnect } from './validate-jumia-self-authorization-for-connect';

type DiscoveryBody = z.infer<typeof jumiaSelfAuthorizationDiscoverySchema>;
type SelectionBody = z.infer<typeof jumiaSelfAuthorizationSelectionSchema> & {
  connectionType: 'self_authorization';
};
function hashClientId(clientId: string): string {
  return crypto.createHash('sha256').update(clientId).digest('hex');
}

export async function handleJumiaSelfAuthorizationConnectRequest(args: {
  body: DiscoveryBody | SelectionBody;
  encryptionKey: string;
  merchantId: string;
  supabase: SupabaseClient;
  retained?: RetainedSelfAuthorizationOperations;
}): Promise<NextResponse> {
  const { body, encryptionKey, merchantId, supabase } = args;
  try {
    if ('operation' in body) {
      const existingShopIdsResult = await loadExistingJumiaShopIdsOrResponse(
        supabase,
        merchantId
      );
      if (existingShopIdsResult instanceof NextResponse)
        return existingShopIdsResult;
      const existingShopIds = existingShopIdsResult;
      const clientKeyHash = hashClientId(body.clientId);
      let discoveryId: string | undefined;
      let discoveryClaim:
        | Awaited<ReturnType<typeof claimJumiaDiscoveryCredentials>>
        | undefined;
      let credentialsRotated = false;
      let rotatedCredentialsPersisted = false;
      let submittedCredentials = body.refreshToken
        ? { clientId: body.clientId, refreshToken: body.refreshToken }
        : undefined;
      // A submitted refresh token is an explicit reauthorization. Do not let
      // an older recovery ID replace credentials the merchant just entered.
      if (body.discoveryId && !body.refreshToken) {
        discoveryClaim = await claimJumiaDiscoveryCredentials({
          discoveryId: body.discoveryId,
          merchantId,
          clientKeyHash,
          encryptionKey,
          supabase,
        });
        if (!discoveryClaim) {
          return NextResponse.json(
            { error: 'Jumia shop discovery expired or is no longer valid' },
            { status: 409 }
          );
        }
        submittedCredentials = discoveryClaim.credentials;
        discoveryId = body.discoveryId;
      }
      if (!submittedCredentials) {
        return NextResponse.json({ error: 'Invalid input' }, { status: 400 });
      }
      let validated: Awaited<
        ReturnType<typeof validateJumiaSelfAuthorizationForConnect>
      >;
      const retainedClaim =
        args.retained && discoveryClaim && body.discoveryId
          ? bindRetainedDiscoveryClaim(
              supabase,
              { merchantId, clientKeyHash, discoveryId: body.discoveryId },
              discoveryClaim
            )
          : undefined;
      try {
        validated = await validateJumiaSelfAuthorizationForConnect({
          retained: args.retained,
          beforeRetainedExchange: retainedClaim?.consumeBeforeExchange,
          clientKeyHash,
          discoveryId: discoveryClaim ? body.discoveryId : undefined,
          encryptionKey,
          merchantId,
          onCredentialsRotated: async ({ credentialCiphertext }) => {
            credentialsRotated = true;
            const fallbackDiscoveryId = retainedClaim
              ? await retainedClaim.saveReplacement(credentialCiphertext)
              : await preserveJumiaSelfAuthorizationDiscoveryAfterRotation(
                  supabase,
                  {
                    ...(discoveryClaim && {
                      discoveryId: body.discoveryId,
                      claimToken: discoveryClaim.claimToken,
                    }),
                    merchantId,
                    clientKeyHash,
                    credentialCiphertext,
                  }
                );
            if (fallbackDiscoveryId) discoveryId = fallbackDiscoveryId;
            rotatedCredentialsPersisted = true;
          },
          submittedCredentials,
          supabase,
        });
      } catch (error) {
        const retryableDiscoveryId =
          discoveryId &&
          ((!retainedClaim?.retired && !credentialsRotated) ||
            rotatedCredentialsPersisted)
            ? discoveryId
            : undefined;
        if (discoveryId || discoveryClaim) {
          if (discoveryClaim && !retainedClaim?.retired) {
            await releaseJumiaDiscoveryClaim({
              discoveryId: body.discoveryId ?? discoveryId ?? '',
              merchantId,
              claimToken: discoveryClaim.claimToken,
              supabase,
            });
          }
          return NextResponse.json(
            {
              error:
                error instanceof Error
                  ? error.message
                  : 'Jumia shop discovery failed',
              ...(retryableDiscoveryId && {
                discoveryId: retryableDiscoveryId,
                retryable: true,
              }),
            },
            {
              status:
                args.retained && error instanceof JumiaApiError
                  ? error.status
                  : 502,
            }
          );
        }
        throw error;
      }
      if (discoveryClaim && !retainedClaim?.retired) {
        await releaseJumiaDiscoveryClaim({
          discoveryId: body.discoveryId ?? discoveryId ?? '',
          merchantId,
          claimToken: discoveryClaim.claimToken,
          supabase,
        });
      }
      if (!discoveryId) {
        discoveryId = await createJumiaSelfAuthorizationDiscovery(supabase, {
          merchantId,
          clientKeyHash,
          credentialCiphertext: jumiaAuthorizationCrypto.encrypt(
            validated.credentials,
            encryptionKey,
            jumiaAuthorizationCrypto.buildAuthorizationContext(
              merchantId,
              clientKeyHash
            )
          ),
        });
      }
      return jumiaSelfAuthorizationHandler.discover({
        credentials: {
          clientId: submittedCredentials.clientId,
          refreshToken: submittedCredentials.refreshToken,
        },
        discoveryId,
        existingShopIds,
        validate: async () => validated,
      });
    }
    if (!('discoveryId' in body)) {
      return NextResponse.json({ error: 'Invalid input' }, { status: 400 });
    }
    const existingShopIdsResult = await loadExistingJumiaShopIdsOrResponse(
      supabase,
      merchantId
    );
    if (existingShopIdsResult instanceof NextResponse)
      return existingShopIdsResult;
    const existingShopIds = existingShopIdsResult;
    const clientKeyHash = hashClientId(body.clientId);
    const discoveryClaim = await claimJumiaSelfAuthorizationDiscovery(
      supabase,
      {
        discoveryId: body.discoveryId,
        merchantId,
        clientKeyHash,
      }
    );
    if (!discoveryClaim) {
      return NextResponse.json(
        { error: 'Jumia shop discovery is busy, expired, or no longer valid' },
        { status: 409 }
      );
    }
    let storedCredentials: ReturnType<typeof jumiaAuthorizationCrypto.decrypt>;
    try {
      storedCredentials = jumiaAuthorizationCrypto.decrypt(
        discoveryClaim.credentialCiphertext,
        encryptionKey,
        jumiaAuthorizationCrypto.buildAuthorizationContext(
          merchantId,
          clientKeyHash
        )
      );
    } catch (error) {
      await releaseJumiaDiscoveryClaim({
        discoveryId: body.discoveryId,
        merchantId,
        claimToken: discoveryClaim.claimToken,
        supabase,
      });
      throw error;
    }
    const expectedRotationVersionRef: { current?: number } = {};
    const recoveryDiscoveryIdRef: { current?: string } = {};
    const retainedClaim = args.retained
      ? bindRetainedDiscoveryClaim(
          supabase,
          { merchantId, clientKeyHash, discoveryId: body.discoveryId },
          discoveryClaim
        )
      : undefined;
    try {
      const response = await jumiaSelfAuthorizationHandler.connect({
        credentials: {
          clientId: storedCredentials.clientId,
          refreshToken: storedCredentials.refreshToken,
        },
        encryptionKey,
        merchantId,
        existingShopIds,
        rpc: async (name, rpcArgs) => supabase.rpc(name, rpcArgs),
        selectedShopIds: body.selectedShopIds,
        validate: (credentials) =>
          validateJumiaSelfAuthorizationForConnect({
            retained: args.retained,
            beforeRetainedExchange: retainedClaim?.consumeBeforeExchange,
            clientKeyHash,
            discoveryId: body.discoveryId,
            encryptionKey,
            merchantId,
            onCredentialsRotated: async ({
              credentialCiphertext,
              expectedRotationVersion,
            }) => {
              if (retainedClaim) {
                recoveryDiscoveryIdRef.current =
                  await retainedClaim.saveReplacement(credentialCiphertext);
                expectedRotationVersionRef.current = expectedRotationVersion;
                return;
              }
              await persistJumiaSelectionRotation({
                supabase,
                discoveryId: body.discoveryId,
                merchantId,
                clientKeyHash,
                claimToken: discoveryClaim.claimToken,
                credentialCiphertext,
                expectedRotationVersion,
                expectedRotationVersionRef,
                recoveryDiscoveryIdRef,
              });
            },
            submittedCredentials: credentials,
            supabase,
          }),
        encrypt: jumiaAuthorizationCrypto.encrypt,
        expectedRotationVersionRef,
      });
      if (
        retainedClaim?.retired &&
        response.ok &&
        response.headers.get('x-jumia-discovery-complete') === 'false'
      ) {
        // The write receipt can include an unlinked grant ID. Use the same
        // active-link lookup as the pre-exchange gate before offering a resume.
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
        recoveryDiscoveryIdRef.current
      );
      if (retainedClaim?.retired) {
        if (response.ok && discoveryComplete && recoveryDiscoveryIdRef.current)
          await retainedClaim.cleanupCompleted(recoveryDiscoveryIdRef.current);
        return response;
      }
      if (!response.ok) {
        await releaseJumiaDiscoveryClaim({
          discoveryId: body.discoveryId,
          merchantId,
          claimToken: discoveryClaim.claimToken,
          supabase,
        });
        return response;
      }
      await cleanupJumiaSelectionDiscovery({
        supabase,
        discoveryId: body.discoveryId,
        merchantId,
        clientKeyHash,
        claimToken: discoveryClaim.claimToken,
        discoveryComplete,
      });
      return response;
    } catch (error) {
      if (!retainedClaim?.retired)
        await releaseJumiaDiscoveryClaim({
          discoveryId: body.discoveryId,
          merchantId,
          claimToken: discoveryClaim.claimToken,
          supabase,
        });
      if (args.retained && recoveryDiscoveryIdRef.current) {
        const response = NextResponse.json(
          {
            error:
              error instanceof JumiaApiError
                ? error.message
                : 'Jumia shop connection failed',
          },
          { status: error instanceof JumiaApiError ? error.status : 502 }
        );
        setJumiaDiscoveryRecoveryHeader(
          response,
          recoveryDiscoveryIdRef.current
        );
        return response;
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof JumiaApiError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    throw error;
  }
}
