import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { VerifiedWorkerRelease } from './verify-worker-release';
import {
  deployStorefrontWorkerToWfp,
  type WfpDeployRequest,
  type WfpDeployResult,
} from './wfp-deployer';

export interface WfpTenantDescriptorPayload {
  merchantId: string;
  merchantSlug: string;
  scriptName: string;
  buildDigest: string;
  claimedRoutes: readonly string[];
  customDomain?: string | null;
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
  if (merchantSlug.length <= 49) {
    return `${merchantSlug}--${prefix}`;
  }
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
  const dec = new TextDecoder();

  const writeJsonObject = async (key: string, value: unknown) => {
    await deps.putR2Object(
      key,
      enc.encode(JSON.stringify(value)),
      'application/json; charset=utf-8'
    );
  };

  const normalizeIsoTimestamp = (val: unknown): string | null => {
    if (typeof val !== 'string' || !val.trim()) return null;
    const ms = Date.parse(val);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  };

  const resolveExistingRoutingContext = async (
    slugKey: string,
    merchantSlug: string,
    supabase: SupabaseClient
  ): Promise<{
    customDomain: string | null;
    edgeSwitchedAt: string | null;
  }> => {
    let r2Context: {
      customDomain: string | null;
      edgeSwitchedAt: string | null;
    } | null = null;
    if (deps.getR2Object) {
      const existingBytes = await deps.getR2Object(slugKey);
      if (existingBytes) {
        try {
          const parsed = JSON.parse(dec.decode(existingBytes)) as {
            customDomain?: unknown;
            edgeSwitchedAt?: unknown;
          };
          r2Context = {
            customDomain:
              typeof parsed.customDomain === 'string' && parsed.customDomain
                ? parsed.customDomain.trim().toLowerCase()
                : null,
            edgeSwitchedAt: normalizeIsoTimestamp(parsed.edgeSwitchedAt),
          };
        } catch {
          // Fall through to Supabase lookup
        }
      }
    }
    if (typeof supabase.rpc === 'function') {
      const { data, error } = await supabase.rpc(
        'resolve_storefront_edge_routing',
        { p_slug: merchantSlug }
      );
      if (error) {
        throw new Error('WFP_CUSTOM_DOMAIN_LOOKUP_FAILED');
      }
      const row = Array.isArray(data) ? data[0] : data;
      const dom =
        row && typeof row === 'object'
          ? (row as { custom_domain?: unknown }).custom_domain
          : null;
      const switched =
        row && typeof row === 'object'
          ? (row as { edge_switched_at?: unknown }).edge_switched_at
          : null;
      return {
        customDomain:
          typeof dom === 'string' && dom.trim()
            ? dom.trim().toLowerCase()
            : (r2Context?.customDomain ?? null),
        edgeSwitchedAt:
          normalizeIsoTimestamp(switched) ?? r2Context?.edgeSwitchedAt ?? null,
      };
    }
    if (r2Context) return r2Context;
    throw new Error('WFP_CUSTOM_DOMAIN_LOOKUP_UNAVAILABLE');
  };

  return {
    async deployPreviewBuild(input: {
      actorUserId: string;
      merchantId: string;
      merchantSlug: string;
      release: VerifiedWorkerRelease;
      claimedRoutes: readonly string[];
      declaredAssets?: WfpDeployRequest['declaredAssets'];
      supabase: SupabaseClient;
    }): Promise<WfpPreviewPromotionResult> {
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
      });

      const previewLabel = buildVersionedPreviewHostLabel(
        input.merchantSlug,
        deployed.buildDigest
      );
      const descriptor: WfpTenantDescriptorPayload = {
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        scriptName: deployed.scriptName,
        buildDigest: deployed.buildDigest,
        claimedRoutes: input.claimedRoutes,
        cspAllowlist: input.release.cspGovernance.allowlist,
        edgeSwitchedAt: null,
      };
      const routingKey = `routing/previews/hosts/${previewLabel}.json`;
      await writeJsonObject(routingKey, descriptor);
      await writeJsonObject(
        `routing/previews/${input.merchantSlug}/latest.json`,
        descriptor
      );

      return {
        ...deployed,
        previewOrigin: `https://${previewLabel}.${previewDomain}`,
        routingKey,
      };
    },

    async promoteConfirmedRelease(input: {
      action: 'publish' | 'rollback';
      actorUserId: string;
      merchantId: string;
      merchantSlug: string;
      customDomain?: string | null;
      edgeSwitchedAt?: string | null;
      release: VerifiedWorkerRelease;
      claimedRoutes: readonly string[];
      declaredAssets?: WfpDeployRequest['declaredAssets'];
      supabase: SupabaseClient;
    }): Promise<WfpProductionPromotionResult> {
      const slugKey = `routing/slugs/${input.merchantSlug}.json`;
      const existingCtx =
        input.customDomain === undefined ||
        typeof input.supabase.rpc === 'function' ||
        deps.getR2Object
          ? await resolveExistingRoutingContext(
              slugKey,
              input.merchantSlug,
              input.supabase
            ).catch((err) => {
              if (input.customDomain === undefined) throw err;
              return { customDomain: null, edgeSwitchedAt: null };
            })
          : { customDomain: null, edgeSwitchedAt: null };
      const effectiveDomain =
        input.customDomain !== undefined
          ? input.customDomain?.trim().toLowerCase() || null
          : existingCtx.customDomain;
      if (
        existingCtx.customDomain &&
        existingCtx.customDomain !== effectiveDomain &&
        !deps.deleteR2Object
      ) {
        throw new Error('WFP_DOMAIN_DESCRIPTOR_DELETE_UNAVAILABLE');
      }
      const effectiveSwitchedAt =
        input.edgeSwitchedAt !== undefined
          ? normalizeIsoTimestamp(input.edgeSwitchedAt)
          : existingCtx.edgeSwitchedAt;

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
      });

      const descriptor: WfpTenantDescriptorPayload = {
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        scriptName: deployed.scriptName,
        buildDigest: deployed.buildDigest,
        claimedRoutes: input.claimedRoutes,
        customDomain: effectiveDomain,
        cspAllowlist: input.release.cspGovernance.allowlist,
        edgeSwitchedAt: effectiveSwitchedAt,
      };

      const routingKeys = [slugKey];
      await writeJsonObject(slugKey, descriptor);

      if (
        existingCtx.customDomain &&
        existingCtx.customDomain !== effectiveDomain &&
        deps.deleteR2Object
      ) {
        await deps.deleteR2Object(
          `routing/domains/${existingCtx.customDomain}.json`
        );
      }
      if (effectiveDomain) {
        const domainKey = `routing/domains/${effectiveDomain}.json`;
        await writeJsonObject(domainKey, descriptor);
        routingKeys.push(domainKey);
      }

      return {
        ...deployed,
        isolatedOrigin: `https://${input.merchantSlug}.${isolatedStoreDomain}`,
        routingKeys,
      };
    },
  };
}
