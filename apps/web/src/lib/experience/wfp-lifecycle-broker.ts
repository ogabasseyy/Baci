import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  extractVerifiedReleaseIdentity,
  resolveVerifiedClaimedRoutes,
  type VerifiedWorkerRelease,
} from './verify-worker-release';
import {
  deployStorefrontWorkerToWfp,
  type WfpDeployRequest,
  type WfpDeployResult,
} from './wfp-deployer';
import { stageWfpPreviewCatalogSnapshot } from './wfp-preview-catalog-stage';
import {
  activatePromotedRoutingDescriptors,
  preparePromotionRollbackSnapshot,
} from './wfp-routing-activation';
import { resolveAndVerifyBrokerRoutingContext } from './wfp-routing-context';
import { retirePublishedRoutingDescriptors } from './wfp-routing-retirement';

export interface WfpTenantDescriptorPayload {
  merchantId: string;
  merchantSlug: string;
  mode?: 'composable' | 'full-code';
  scriptName: string;
  buildDigest: string;
  claimedRoutes: readonly string[];
  customDomain?: string | null;
  frameAncestorOrigins?: readonly string[];
  cspAllowlist?: {
    scriptOrigins: readonly string[];
    connectOrigins: readonly string[];
    imgOrigins: readonly string[];
  };
  edgeSwitchedAt?: string | null;
}

export interface WfpLifecycleBrokerDeps {
  accountId: string;
  previewToken?: string;
  prodToken?: string;
  previewDomain?: string;
  isolatedStoreDomain?: string;
  fetchImpl?: typeof fetch;
  putR2Object: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
  getR2Object?: (key: string) => Promise<Uint8Array | null>;
  deleteR2Object?: (key: string) => Promise<void>;
}

export interface WfpPreviewPromotionResult extends WfpDeployResult {
  previewOrigin: string;
  routingKey: string;
}
export interface WfpProductionPromotionResult extends WfpDeployResult {
  isolatedOrigin: string;
  routingKeys: string[];
}

export function buildVersionedPreviewHostLabel(
  merchantSlug: string,
  buildDigest: string
): string {
  const prefix = buildDigest.slice(0, 12).toLowerCase();
  if (merchantSlug.length <= 49) return `${merchantSlug}--${prefix}`;
  const slugHash = createHash('sha256')
    .update(merchantSlug)
    .digest('hex')
    .slice(0, 8);
  const head = merchantSlug.slice(0, 39).replace(/-+$/, '') || 'store';
  return `${head}-${slugHash}--${prefix}`;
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

  return {
    async deployPreviewBuild(input: {
      actorUserId: string;
      merchantId: string;
      merchantSlug: string;
      release: VerifiedWorkerRelease;
      claimedRoutes?: readonly string[];
      declaredAssets?: WfpDeployRequest['declaredAssets'];
      supabase: SupabaseClient;
    }): Promise<WfpPreviewPromotionResult> {
      const claimedRoutes = resolveVerifiedClaimedRoutes(
        input.release,
        input.claimedRoutes
      );
      const identity = extractVerifiedReleaseIdentity(input.release);
      if (!identity?.cspAllowlist) {
        throw new Error('WFP_RELEASE_UNSIGNED_CSP_ALLOWLIST');
      }
      await resolveAndVerifyBrokerRoutingContext({
        slugKey: `routing/slugs/${input.merchantSlug}.json`,
        actorUserId: input.actorUserId,
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        requestedDomain: undefined,
        requestedSwitchedAt: undefined,
        getR2Object: deps.getR2Object,
        supabase: input.supabase,
      });
      let previewOrigin = '';
      let routingKey = '';
      let priorPreviewBytes: Uint8Array | null | undefined;
      const deployed = await deployStorefrontWorkerToWfp({
        accountId: deps.accountId,
        environment: 'preview',
        action: 'deploy',
        actorUserId: input.actorUserId,
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        release: input.release,
        previewToken: deps.previewToken,
        prodToken: deps.prodToken,
        supabase: input.supabase,
        fetchImpl: deps.fetchImpl,
        uploadReleaseAsset: deps.putR2Object,
        declaredAssets: input.declaredAssets,
        rollbackAfterAuditFailure: async () => {
          if (!routingKey || priorPreviewBytes === undefined) return;
          if (priorPreviewBytes !== null) {
            await deps.putR2Object(
              routingKey,
              priorPreviewBytes,
              'application/json; charset=utf-8'
            );
          } else if (deps.deleteR2Object) {
            await deps.deleteR2Object(routingKey);
          }
        },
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
          if (deps.getR2Object) {
            priorPreviewBytes = await deps.getR2Object(routingKey);
          }
          await writeJsonObject(routingKey, {
            merchantId: input.merchantId,
            merchantSlug: input.merchantSlug,
            mode: identity?.mode ?? 'full-code',
            scriptName: res.scriptName,
            buildDigest: res.buildDigest,
            claimedRoutes,
            frameAncestorOrigins: identity?.frameAncestorOrigins,
            cspAllowlist: identity.cspAllowlist,
            edgeSwitchedAt: null,
          } satisfies WfpTenantDescriptorPayload);
        },
      });

      return { ...deployed, previewOrigin, routingKey };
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
      const claimedRoutes = resolveVerifiedClaimedRoutes(
        input.release,
        input.claimedRoutes
      );
      const identity = extractVerifiedReleaseIdentity(input.release);
      if (!identity?.cspAllowlist) {
        throw new Error('WFP_RELEASE_UNSIGNED_CSP_ALLOWLIST');
      }
      const slugKey = `routing/slugs/${input.merchantSlug}.json`;
      const {
        effectiveDomain,
        effectiveDomains,
        previousR2Domain,
        previousR2Domains,
        pendingSupersededDomains,
        effectiveSwitchedAt,
      } = await resolveAndVerifyBrokerRoutingContext({
        slugKey,
        actorUserId: input.actorUserId,
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        requestedDomain: input.customDomain,
        requestedSwitchedAt: input.edgeSwitchedAt,
        getR2Object: deps.getR2Object,
        supabase: input.supabase,
      });
      const rollbackPromotion = await preparePromotionRollbackSnapshot({
        slugKey,
        effectiveDomains,
        previousR2Domain,
        previousR2Domains,
        pendingSupersededDomains,
        getR2Object: deps.getR2Object,
        putR2Object: deps.putR2Object,
        deleteR2Object: deps.deleteR2Object,
      });

      const routingKeys: string[] = [];
      const deployed = await deployStorefrontWorkerToWfp({
        accountId: deps.accountId,
        environment: 'production',
        action: input.action === 'rollback' ? 'rollback' : 'deploy',
        actorUserId: input.actorUserId,
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        release: input.release,
        previewToken: deps.previewToken,
        prodToken: deps.prodToken,
        supabase: input.supabase,
        fetchImpl: deps.fetchImpl,
        uploadReleaseAsset: deps.putR2Object,
        declaredAssets: input.declaredAssets,
        rollbackAfterAuditFailure: rollbackPromotion,
        afterUploadBeforeAudit: async (res) => {
          const placed = await activatePromotedRoutingDescriptors({
            slugKey,
            effectiveDomain,
            effectiveDomains,
            previousR2Domain,
            previousR2Domains,
            pendingSupersededDomains,
            descriptor: {
              merchantId: input.merchantId,
              merchantSlug: input.merchantSlug,
              mode: identity?.mode ?? 'full-code',
              scriptName: res.scriptName,
              buildDigest: res.buildDigest,
              claimedRoutes,
              customDomain: effectiveDomain,
              frameAncestorOrigins: identity?.frameAncestorOrigins,
              cspAllowlist: identity.cspAllowlist,
              edgeSwitchedAt: effectiveSwitchedAt,
            } satisfies WfpTenantDescriptorPayload,
            writeJsonObject,
            getR2Object: deps.getR2Object,
            putR2Object: deps.putR2Object,
            deleteR2Object: deps.deleteR2Object,
          });
          routingKeys.push(...placed);
        },
      });

      return {
        ...deployed,
        isolatedOrigin: `https://${input.merchantSlug}.${isolatedStoreDomain}`,
        routingKeys,
      };
    },

    async unpublishProductionRelease(input: {
      actorUserId: string;
      merchantId: string;
      merchantSlug: string;
      supabase: SupabaseClient;
    }): Promise<{ retiredKeys: string[] }> {
      if (!deps.deleteR2Object || !deps.getR2Object) {
        throw new Error('WFP_DOMAIN_DESCRIPTOR_DELETE_UNAVAILABLE');
      }
      const slugKey = `routing/slugs/${input.merchantSlug}.json`;
      const { previousR2Domain, previousR2Domains, pendingSupersededDomains } =
        await resolveAndVerifyBrokerRoutingContext({
          slugKey,
          actorUserId: input.actorUserId,
          merchantId: input.merchantId,
          merchantSlug: input.merchantSlug,
          requestedDomain: undefined,
          requestedSwitchedAt: undefined,
          getR2Object: deps.getR2Object,
          supabase: input.supabase,
        });
      return retirePublishedRoutingDescriptors({
        slugKey,
        actorUserId: input.actorUserId,
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        domainsToRetire: Array.from(
          new Set([
            ...(previousR2Domain ? [previousR2Domain] : []),
            ...previousR2Domains,
            ...pendingSupersededDomains,
          ])
        ),
        deleteR2Object: deps.deleteR2Object,
        insertAuditRow: (row) => input.supabase.from('audit_logs').insert(row),
      });
    },
  };
}
