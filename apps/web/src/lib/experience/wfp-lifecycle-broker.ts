import type { SupabaseClient } from '@supabase/supabase-js';
import type { VerifiedWorkerRelease } from './verify-worker-release';
import {
  assertCustomDomainRouteTokenReady,
  syncPromotedCustomDomainRoutes,
} from './wfp-custom-domain-routes';
import {
  deployStorefrontWorkerToWfp,
  type WfpDeployRequest,
  type WfpDeployResult,
} from './wfp-deployer';
import { withDistributedMerchantR2Lease } from './wfp-distributed-merchant-lease';
import {
  executeBrokerPreviewDeploy,
  type WfpPreviewPromotionResult,
} from './wfp-preview-deploy';
import {
  reapBrokerMerchantPreviews,
  reapBrokerMerchantPreviewsBestEffort,
} from './wfp-preview-reaper';
import {
  activatePromotedRoutingDescriptors,
  preparePromotionRollbackSnapshot,
  runDualPromotionRollback,
  syncBrokerEdgeServingState,
  verifySignedBrokerRelease,
} from './wfp-routing-activation';
import { resolveAndVerifyBrokerRoutingContext } from './wfp-routing-context';
import {
  buildVersionedPreviewHostLabel,
  DEFAULT_PREVIEW_TTL_MS,
  executeBrokerUnpublish,
  type WfpLifecycleBrokerDeps,
  type WfpTenantDescriptorPayload,
} from './wfp-routing-retirement';

export {
  buildVersionedPreviewHostLabel,
  DEFAULT_PREVIEW_TTL_MS,
  type WfpLifecycleBrokerDeps,
  type WfpPreviewPromotionResult,
  type WfpTenantDescriptorPayload,
};
export interface WfpProductionPromotionResult extends WfpDeployResult {
  isolatedOrigin: string;
  routingKeys: string[];
}
export function createWfpExperienceBroker(deps: WfpLifecycleBrokerDeps) {
  const previewDomain = deps.previewDomain ?? 'baci-preview.com';
  const isolatedStoreDomain = deps.isolatedStoreDomain ?? 'mybaci.store';
  const enc = new TextEncoder();
  const writeJsonObject = (key: string, value: unknown) =>
    deps.putR2Object(
      key,
      enc.encode(JSON.stringify(value)),
      'application/json; charset=utf-8'
    );
  const sharedDeployDeps = {
    accountId: deps.accountId,
    previewToken: deps.previewToken,
    prodToken: deps.prodToken,
    brokerAuditToken: deps.brokerAuditToken,
    fetchImpl: deps.fetchImpl,
    uploadReleaseAsset: deps.putR2Object,
  };
  return {
    deployPreviewBuild: (
      input: Parameters<typeof executeBrokerPreviewDeploy>[2]
    ) => executeBrokerPreviewDeploy(deps, previewDomain, input),
    async promoteConfirmedRelease(input: {
      action: 'publish' | 'rollback';
      actorUserId: string;
      merchantId: string;
      merchantSlug: string;
      customDomain?: string | null;
      edgeSwitchedAt?: string | null;
      release: VerifiedWorkerRelease;
      claimedRoutes?: readonly string[];
      declaredAssets?: WfpDeployRequest['declaredAssets'];
      verifyPromotionFence?: () => Promise<boolean>;
      supabase: SupabaseClient;
    }): Promise<WfpProductionPromotionResult> {
      const { claimedRoutes, identity, cspAllowlist } =
        verifySignedBrokerRelease(input.release, input.claimedRoutes);
      const slugKey = `routing/slugs/${input.merchantSlug}.json`;
      if (!deps.getR2Object) {
        await resolveAndVerifyBrokerRoutingContext({
          slugKey,
          actorUserId: input.actorUserId,
          merchantId: input.merchantId,
          merchantSlug: input.merchantSlug,
          requestedDomain: input.customDomain,
          requestedSwitchedAt: input.edgeSwitchedAt,
          getR2Object: undefined,
          supabase: input.supabase,
        });
      }
      if (!deps.getR2Object || !deps.deleteR2Object)
        throw new Error('WFP_DOMAIN_ROLLBACK_SNAPSHOT_REQUIRED');
      if (!deps.putR2ObjectIfMatch || !deps.getR2ObjectEtag)
        throw new Error('WFP_PROMOTION_CAS_REQUIRED');
      return withDistributedMerchantR2Lease({
        merchantId: input.merchantId,
        getR2Object: deps.getR2Object,
        getR2ObjectEtag: deps.getR2ObjectEtag,
        putR2ObjectIfMatch: deps.putR2ObjectIfMatch,
        deleteR2Object: deps.deleteR2Object,
        fn: async (leaseGuard) => {
          if (
            input.verifyPromotionFence &&
            !(await input.verifyPromotionFence())
          ) {
            throw new Error('WFP_PROMOTION_SUPERSEDED');
          }
          const ctx = await resolveAndVerifyBrokerRoutingContext({
            slugKey,
            actorUserId: input.actorUserId,
            merchantId: input.merchantId,
            merchantSlug: input.merchantSlug,
            requestedDomain: input.customDomain,
            requestedSwitchedAt: input.edgeSwitchedAt,
            getR2Object: deps.getR2Object,
            supabase: input.supabase,
          });
          assertCustomDomainRouteTokenReady({
            saasZoneId: deps.saasZoneId,
            cloudflareRouteToken: deps.cloudflareRouteToken,
            prodToken: deps.prodToken,
            previewToken: deps.previewToken,
            domains: [
              ...ctx.effectiveDomains,
              ...(ctx.previousR2Domain ? [ctx.previousR2Domain] : []),
              ...ctx.previousR2Domains,
              ...ctx.pendingSupersededDomains,
            ],
          });
          const switchedAtToPersist =
            ctx.effectiveSwitchedAt ?? new Date().toISOString();
          const snapshot = await preparePromotionRollbackSnapshot({
            slugKey,
            effectiveDomains: ctx.effectiveDomains,
            previousR2Domain: ctx.previousR2Domain,
            previousR2Domains: ctx.previousR2Domains,
            pendingSupersededDomains: ctx.pendingSupersededDomains,
            getR2Object: deps.getR2Object,
            getR2ObjectEtag: deps.getR2ObjectEtag,
            putR2Object: deps.putR2Object,
            putR2ObjectIfMatch: deps.putR2ObjectIfMatch,
            deleteR2Object: deps.deleteR2Object,
          });
          let activatedDbState = false;
          let rollbackCustomDomainRoutes: (() => Promise<void>) | undefined;
          const rollbackPromotion = () =>
            runDualPromotionRollback(
              snapshot.rollback,
              () =>
                activatedDbState &&
                !ctx.wasEdgeEnabled &&
                snapshot.shouldCompensateOwnedEffects(),
              () =>
                syncBrokerEdgeServingState({
                  supabase: input.supabase,
                  merchantId: input.merchantId,
                  merchantSlug: input.merchantSlug,
                  edgeEnabled: false,
                  clearSwitchedAt: ctx.effectiveSwitchedAt === null,
                  brokerAuditToken: deps.brokerAuditToken,
                  errorCode: 'WFP_EDGE_STATE_ROLLBACK_FAILED',
                }),
              () =>
                snapshot.shouldCompensateOwnedEffects()
                  ? (rollbackCustomDomainRoutes?.() ?? Promise.resolve())
                  : Promise.resolve()
            );
          const routingKeys: string[] = [];
          const deployed = await deployStorefrontWorkerToWfp({
            ...sharedDeployDeps,
            environment: 'production',
            action: input.action === 'rollback' ? 'rollback' : 'deploy',
            actorUserId: input.actorUserId,
            merchantId: input.merchantId,
            merchantSlug: input.merchantSlug,
            release: input.release,
            supabase: input.supabase,
            declaredAssets: input.declaredAssets,
            rollbackAfterAuditFailure: rollbackPromotion,
            canDeleteUploadedScriptOnRollback: (res) =>
              ctx.previousBuildDigest !== res.buildDigest,
            afterUploadBeforeAudit: async (res) => {
              await leaseGuard.verifyStillOwned();
              if (
                input.verifyPromotionFence &&
                !(await input.verifyPromotionFence())
              ) {
                throw new Error('WFP_PROMOTION_SUPERSEDED');
              }
              const prevDigest =
                input.action === 'publish' &&
                ctx.previousBuildDigest &&
                ctx.previousBuildDigest !== res.buildDigest
                  ? ctx.previousBuildDigest
                  : null;
              const placed = await activatePromotedRoutingDescriptors({
                slugKey,
                effectiveDomain: ctx.effectiveDomain,
                effectiveDomains: ctx.effectiveDomains,
                previousR2Domain: ctx.previousR2Domain,
                previousR2Domains: ctx.previousR2Domains,
                pendingSupersededDomains: ctx.pendingSupersededDomains,
                expectedSlugEtag: snapshot.initialSlugEtag,
                onSlugEtagCommitted: snapshot.markSlugOwned,
                descriptor: {
                  merchantId: input.merchantId,
                  merchantSlug: input.merchantSlug,
                  mode: identity.mode ?? 'full-code',
                  scriptName: res.scriptName,
                  buildDigest: res.buildDigest,
                  previousBuildDigest: prevDigest,
                  claimedRoutes,
                  customDomain: ctx.effectiveDomain,
                  frameAncestorOrigins: identity.frameAncestorOrigins,
                  cspAllowlist,
                  edgeSwitchedAt: switchedAtToPersist,
                } satisfies WfpTenantDescriptorPayload,
                writeJsonObject,
                getR2Object: deps.getR2Object,
                getR2ObjectEtag: deps.getR2ObjectEtag,
                putR2Object: deps.putR2Object,
                putR2ObjectIfMatch: deps.putR2ObjectIfMatch,
                deleteR2Object: deps.deleteR2Object,
              });
              rollbackCustomDomainRoutes = await syncPromotedCustomDomainRoutes(
                {
                  saasZoneId: deps.saasZoneId,
                  apiToken: deps.cloudflareRouteToken,
                  fetchImpl: deps.fetchImpl,
                  effectiveDomains: ctx.effectiveDomains,
                  previousR2Domain: ctx.previousR2Domain,
                  previousR2Domains: ctx.previousR2Domains,
                  pendingSupersededDomains: ctx.pendingSupersededDomains,
                }
              );
              await leaseGuard.verifyStillOwned();
              await syncBrokerEdgeServingState({
                supabase: input.supabase,
                merchantId: input.merchantId,
                merchantSlug: input.merchantSlug,
                edgeEnabled: true,
                brokerAuditToken: deps.brokerAuditToken,
                switchedAt: switchedAtToPersist,
                errorCode: 'WFP_EDGE_STATE_ACTIVATION_FAILED',
              });
              activatedDbState = true;
              await leaseGuard.verifyStillOwned();
              routingKeys.push(...placed);
            },
          });
          await reapBrokerMerchantPreviewsBestEffort(
            deps,
            input.merchantId,
            input.merchantSlug
          );
          return {
            ...deployed,
            isolatedOrigin: `https://${input.merchantSlug}.${isolatedStoreDomain}`,
            routingKeys,
          };
        },
      });
    },
    reapExpiredPreviews: (input: {
      merchantId: string;
      merchantSlug: string;
      nowMs?: number;
    }) =>
      reapBrokerMerchantPreviews(
        deps,
        input.merchantId,
        input.merchantSlug,
        input.nowMs
      ),
    unpublishProductionRelease: (
      input: Parameters<typeof executeBrokerUnpublish>[1]
    ) => executeBrokerUnpublish(deps, input),
  };
}
