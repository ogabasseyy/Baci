import type { SupabaseClient } from '@supabase/supabase-js';
import type { VerifiedWorkerRelease } from './verify-worker-release';
import type {
  WfpLifecycleBrokerDeps,
  WfpTenantDescriptorPayload,
} from './wfp-custom-domain-routes';
import {
  deployStorefrontWorkerToWfp,
  type WfpDeployRequest,
  type WfpDeployResult,
} from './wfp-deployer';
import { withDistributedMerchantR2Lease } from './wfp-distributed-merchant-lease';
import { stageWfpPreviewCatalogSnapshot } from './wfp-preview-catalog-stage';
import {
  parsePreviewGrantState,
  removeMerchantPreviewGrantDigest,
  writeMerchantPreviewGrantIndex,
} from './wfp-preview-grant-index';
import { verifySignedBrokerRelease } from './wfp-routing-activation';
import { resolveAndVerifyBrokerRoutingContext } from './wfp-routing-context';
import {
  buildVersionedPreviewHostLabel,
  DEFAULT_PREVIEW_TTL_MS,
} from './wfp-routing-retirement';
import { collectPreviewDigestKeysToRetire } from './wfp-snapshot-content-type';

const PREVIEW_TOMBSTONE_BYTES = new TextEncoder().encode(
  JSON.stringify({ tombstone: true })
);

export interface WfpPreviewPromotionResult extends WfpDeployResult {
  previewOrigin: string;
  routingKey: string;
  previewExpiresAt: string;
}

export async function executeBrokerPreviewDeploy(
  deps: WfpLifecycleBrokerDeps,
  previewDomain: string,
  input: {
    actorUserId: string;
    merchantId: string;
    merchantSlug: string;
    release: VerifiedWorkerRelease;
    claimedRoutes?: readonly string[];
    declaredAssets?: WfpDeployRequest['declaredAssets'];
    previewTtlMs?: number;
    supabase: SupabaseClient;
  }
): Promise<WfpPreviewPromotionResult> {
  const { claimedRoutes, identity, cspAllowlist } = verifySignedBrokerRelease(
    input.release,
    input.claimedRoutes
  );
  if (!deps.getR2Object || !deps.deleteR2Object) {
    throw new Error('WFP_DOMAIN_ROLLBACK_SNAPSHOT_REQUIRED');
  }
  if (!deps.putR2ObjectIfMatch || !deps.getR2ObjectEtag) {
    throw new Error('WFP_PREVIEW_GRANT_CAS_REQUIRED');
  }
  const getR2 = deps.getR2Object;
  const delR2 = deps.deleteR2Object;
  const getEtag = deps.getR2ObjectEtag;
  const putIfMatch = deps.putR2ObjectIfMatch;
  const enc = new TextEncoder();
  const normMerchantId = input.merchantId.toLowerCase();
  const grantKey = `routing/previews/merchants/${normMerchantId}.json`;

  return await withDistributedMerchantR2Lease({
    merchantId: input.merchantId,
    getR2Object: getR2,
    getR2ObjectEtag: getEtag,
    putR2ObjectIfMatch: putIfMatch,
    deleteR2Object: delR2,
    fn: async (leaseGuard) => {
      const previewCtx = await resolveAndVerifyBrokerRoutingContext({
        slugKey: `routing/slugs/${input.merchantSlug}.json`,
        actorUserId: input.actorUserId,
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        requestedDomain: undefined,
        requestedSwitchedAt: undefined,
        getR2Object: getR2,
        supabase: input.supabase,
      });
      const ttlMs =
        input.previewTtlMs && input.previewTtlMs > 0
          ? input.previewTtlMs
          : DEFAULT_PREVIEW_TTL_MS;
      const previewExpiresAt = new Date(Date.now() + ttlMs).toISOString();
      const previewLabel = buildVersionedPreviewHostLabel(
        input.merchantSlug,
        input.release.buildDigest
      );
      const previewOrigin = `https://${previewLabel}.${previewDomain}`;
      const routingKey = `routing/previews/hosts/${previewLabel}.json`;
      let priorPreviewBytes = await getR2(routingKey);
      let wroteGrantDigest: string | null = null;
      let ownedPreviewHostEtag: string | null | undefined;
      let hostRollbackSucceeded = true;

      const deployed = await deployStorefrontWorkerToWfp({
        accountId: deps.accountId,
        previewToken: deps.previewToken,
        prodToken: deps.prodToken,
        brokerAuditToken: deps.brokerAuditToken,
        fetchImpl: deps.fetchImpl,
        uploadReleaseAsset: deps.putR2Object,
        environment: 'preview',
        action: 'deploy',
        actorUserId: input.actorUserId,
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        release: input.release,
        supabase: input.supabase,
        declaredAssets: input.declaredAssets,
        rollbackAfterAuditFailure: async () => {
          if (routingKey && ownedPreviewHostEtag) {
            const restored = await putIfMatch(
              routingKey,
              priorPreviewBytes ?? PREVIEW_TOMBSTONE_BYTES,
              'application/json; charset=utf-8',
              ownedPreviewHostEtag
            );
            if (!restored) {
              hostRollbackSucceeded = false;
              throw new Error('WFP_PREVIEW_HOST_ROLLBACK_CONFLICT');
            }
          }
          if (wroteGrantDigest && priorPreviewBytes === null) {
            await removeMerchantPreviewGrantDigest({
              merchantId: input.merchantId,
              merchantSlug: input.merchantSlug,
              buildDigest: wroteGrantDigest,
              getR2Object: getR2,
              getR2ObjectEtag: getEtag,
              putR2ObjectIfMatch: putIfMatch,
            });
          }
        },
        canDeleteUploadedScriptOnRollback: () =>
          hostRollbackSucceeded && priorPreviewBytes === null,
        afterUploadBeforeAudit: async (res) => {
          await leaseGuard.verifyStillOwned();
          await stageWfpPreviewCatalogSnapshot({
            merchantId: input.merchantId,
            buildDigest: res.buildDigest,
            supabase: input.supabase,
            putR2Object: deps.putR2Object,
          });
          await leaseGuard.verifyStillOwned();
          const hostEtagBefore = (await getEtag(routingKey)) ?? null;
          priorPreviewBytes = await getR2(routingKey);
          const priorHostEtag =
            priorPreviewBytes === null
              ? null
              : ((await getEtag(routingKey)) ?? null);
          if (priorPreviewBytes !== null && !priorHostEtag) {
            throw new Error('WFP_R2_MISSING_ETAG');
          }
          if (hostEtagBefore !== priorHostEtag) {
            throw new Error('WFP_PREVIEW_HOST_CONFLICT');
          }
          const { evictedDigests } = await writeMerchantPreviewGrantIndex({
            merchantId: input.merchantId,
            merchantSlug: input.merchantSlug,
            buildDigest: res.buildDigest,
            previewExpiresAt,
            getR2Object: getR2,
            getR2ObjectEtag: getEtag,
            putR2ObjectIfMatch: putIfMatch,
          });
          wroteGrantDigest = res.buildDigest;
          for (const evictedDigest of evictedDigests) {
            await leaseGuard.verifyStillOwned();
            const latestGrant = parsePreviewGrantState(await getR2(grantKey));
            if (latestGrant.digests.includes(evictedDigest.toLowerCase())) {
              continue;
            }
            const evictedLabel = buildVersionedPreviewHostLabel(
              input.merchantSlug,
              evictedDigest
            );
            const retiredDigestKeys = await collectPreviewDigestKeysToRetire(
              normMerchantId,
              evictedDigest,
              getR2
            );
            for (const key of retiredDigestKeys) {
              await delR2(key);
            }
            await delR2(`routing/previews/hosts/${evictedLabel}.json`);
          }
          const hostPayload: WfpTenantDescriptorPayload = {
            merchantId: input.merchantId,
            merchantSlug: input.merchantSlug,
            mode: identity.mode ?? 'full-code',
            scriptName: res.scriptName,
            buildDigest: res.buildDigest,
            claimedRoutes,
            frameAncestorOrigins: identity.frameAncestorOrigins,
            cspAllowlist,
            edgeSwitchedAt: null,
            previewExpiresAt,
            requirePublishedState: previewCtx.isPublished === true,
          };
          await leaseGuard.verifyStillOwned();
          const hostOk = await putIfMatch(
            routingKey,
            enc.encode(JSON.stringify(hostPayload)),
            'application/json; charset=utf-8',
            priorHostEtag
          );
          if (!hostOk) throw new Error('WFP_PREVIEW_HOST_CONFLICT');
          ownedPreviewHostEtag = await getEtag(routingKey);
        },
      });
      return { ...deployed, previewOrigin, routingKey, previewExpiresAt };
    },
  });
}
