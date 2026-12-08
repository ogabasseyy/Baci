import type { SupabaseClient } from '@supabase/supabase-js';
import type { VerifiedWorkerRelease } from './verify-worker-release';
import { syncPromotedCustomDomainRoutes } from './wfp-custom-domain-routes';
import {
  deployStorefrontWorkerToWfp,
  type WfpDeployRequest,
  type WfpDeployResult,
} from './wfp-deployer';
import { stageWfpPreviewCatalogSnapshot } from './wfp-preview-catalog-stage';
import {
  activatePromotedRoutingDescriptors,
  preparePromotionRollbackSnapshot,
  runDualPromotionRollback,
  syncBrokerEdgeServingState,
  verifySignedBrokerRelease,
  writeMerchantPreviewGrantIndex,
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
  type WfpTenantDescriptorPayload,
};
export interface WfpPreviewPromotionResult extends WfpDeployResult {
  previewOrigin: string;
  routingKey: string;
  previewExpiresAt: string;
}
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
    // Accepted share-link capability threat model: preview origins (`<slug>--<digest12>.baci-preview.com`)
    // act as time-bounded (`DEFAULT_PREVIEW_TTL_MS` = 24h), `noindex, nofollow`, `Referrer-Policy: no-referrer`,
    // `Cache-Control: private, no-store` capability URLs backed by the revocable R2 merchant grant index
    // and `resolve_storefront_preview_routing` audit verification; preview URLs are never persisted in audit logs.
    async deployPreviewBuild(input: {
      actorUserId: string;
      merchantId: string;
      merchantSlug: string;
      release: VerifiedWorkerRelease;
      claimedRoutes?: readonly string[];
      declaredAssets?: WfpDeployRequest['declaredAssets'];
      previewTtlMs?: number;
      supabase: SupabaseClient;
    }): Promise<WfpPreviewPromotionResult> {
      const { claimedRoutes, identity, cspAllowlist } =
        verifySignedBrokerRelease(input.release, input.claimedRoutes);
      if (!deps.getR2Object || !deps.deleteR2Object)
        throw new Error('WFP_DOMAIN_ROLLBACK_SNAPSHOT_REQUIRED');
      const getR2 = deps.getR2Object;
      const delR2 = deps.deleteR2Object;
      const previewCtx = await resolveAndVerifyBrokerRoutingContext({
        slugKey: `routing/slugs/${input.merchantSlug}.json`,
        actorUserId: input.actorUserId,
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        requestedDomain: undefined,
        requestedSwitchedAt: undefined,
        getR2Object: deps.getR2Object,
        supabase: input.supabase,
      });
      const ttlMs =
        input.previewTtlMs && input.previewTtlMs > 0
          ? input.previewTtlMs
          : DEFAULT_PREVIEW_TTL_MS;
      const previewExpiresAt = new Date(Date.now() + ttlMs).toISOString();
      let previewOrigin = '';
      let routingKey = '';
      let grantKey = '';
      let priorPreviewBytes: Uint8Array | null | undefined;
      let priorGrantBytes: Uint8Array | null | undefined;
      const restoreOrDelete = (k: string, p: Uint8Array | null | undefined) =>
        !k || p === undefined
          ? Promise.resolve()
          : p !== null
            ? deps.putR2Object(k, p, 'application/json; charset=utf-8')
            : delR2(k);
      const deployed = await deployStorefrontWorkerToWfp({
        ...sharedDeployDeps,
        environment: 'preview',
        action: 'deploy',
        actorUserId: input.actorUserId,
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        release: input.release,
        supabase: input.supabase,
        declaredAssets: input.declaredAssets,
        rollbackAfterAuditFailure: async () => {
          await restoreOrDelete(routingKey, priorPreviewBytes);
          await restoreOrDelete(grantKey, priorGrantBytes);
        },
        canDeleteUploadedScriptOnRollback: () => priorPreviewBytes === null,
        afterUploadBeforeAudit: async (res) => {
          await stageWfpPreviewCatalogSnapshot({
            merchantId: input.merchantId,
            buildDigest: res.buildDigest,
            supabase: input.supabase,
            putR2Object: deps.putR2Object,
          });
          const previewLabel = buildVersionedPreviewHostLabel(
            input.merchantSlug,
            res.buildDigest
          );
          previewOrigin = `https://${previewLabel}.${previewDomain}`;
          routingKey = `routing/previews/hosts/${previewLabel}.json`;
          priorPreviewBytes = await getR2(routingKey);
          const grant = await writeMerchantPreviewGrantIndex({
            merchantId: input.merchantId,
            merchantSlug: input.merchantSlug,
            buildDigest: res.buildDigest,
            getR2Object: getR2,
            getR2ObjectEtag: deps.getR2ObjectEtag,
            putR2ObjectIfMatch: deps.putR2ObjectIfMatch,
            writeJsonObject,
          });
          grantKey = grant.grantKey;
          priorGrantBytes = grant.priorGrantBytes;
          await writeJsonObject(routingKey, {
            merchantId: input.merchantId,
            merchantSlug: input.merchantSlug,
            mode: identity?.mode ?? 'full-code',
            scriptName: res.scriptName,
            buildDigest: res.buildDigest,
            claimedRoutes,
            frameAncestorOrigins: identity.frameAncestorOrigins,
            cspAllowlist,
            edgeSwitchedAt: null,
            previewExpiresAt,
            requirePublishedState: previewCtx.isPublished === true,
          } satisfies WfpTenantDescriptorPayload);
        },
      });
      return { ...deployed, previewOrigin, routingKey, previewExpiresAt };
    },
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
      supabase: SupabaseClient;
    }): Promise<WfpProductionPromotionResult> {
      const { claimedRoutes, identity, cspAllowlist } =
        verifySignedBrokerRelease(input.release, input.claimedRoutes);
      const slugKey = `routing/slugs/${input.merchantSlug}.json`;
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
      const switchedAtToPersist =
        ctx.effectiveSwitchedAt ?? new Date().toISOString();
      const rollbackR2 = await preparePromotionRollbackSnapshot({
        slugKey,
        effectiveDomains: ctx.effectiveDomains,
        previousR2Domain: ctx.previousR2Domain,
        previousR2Domains: ctx.previousR2Domains,
        pendingSupersededDomains: ctx.pendingSupersededDomains,
        getR2Object: deps.getR2Object,
        putR2Object: deps.putR2Object,
        deleteR2Object: deps.deleteR2Object,
      });
      let activatedDbState = false;
      let rollbackCustomDomainRoutes: (() => Promise<void>) | undefined;
      const rollbackPromotion = () =>
        runDualPromotionRollback(
          rollbackR2,
          () => activatedDbState && !ctx.wasEdgeEnabled,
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
          () => rollbackCustomDomainRoutes?.() ?? Promise.resolve()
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
            putR2Object: deps.putR2Object,
            deleteR2Object: deps.deleteR2Object,
          });
          rollbackCustomDomainRoutes = await syncPromotedCustomDomainRoutes({
            saasZoneId: deps.saasZoneId,
            apiToken: deps.cloudflareRouteToken ?? deps.prodToken,
            fetchImpl: deps.fetchImpl,
            effectiveDomains: ctx.effectiveDomains,
            previousR2Domain: ctx.previousR2Domain,
            previousR2Domains: ctx.previousR2Domains,
            pendingSupersededDomains: ctx.pendingSupersededDomains,
          });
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
          routingKeys.push(...placed);
        },
      });
      return {
        ...deployed,
        isolatedOrigin: `https://${input.merchantSlug}.${isolatedStoreDomain}`,
        routingKeys,
      };
    },
    unpublishProductionRelease: (
      input: Parameters<typeof executeBrokerUnpublish>[1]
    ) => executeBrokerUnpublish(deps, input),
  };
}
