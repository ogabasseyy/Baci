import type { SupabaseClient } from '@supabase/supabase-js';
import type { VerifiedWorkerRelease } from './verify-worker-release';
import {
  deployStorefrontWorkerToWfp,
  type WfpDeployResult,
} from './wfp-deployer';

export interface WfpTenantDescriptorPayload {
  merchantId: string;
  merchantSlug: string;
  scriptName: string;
  buildDigest: string;
  claimedRoutes: readonly string[];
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
}

export interface WfpPreviewPromotionResult extends WfpDeployResult {
  previewOrigin: string;
  routingKey: string;
}

export interface WfpProductionPromotionResult extends WfpDeployResult {
  isolatedOrigin: string;
  routingKeys: string[];
}

export function createWfpExperienceBroker(deps: WfpLifecycleBrokerDeps) {
  const previewDomain = deps.previewDomain ?? 'baci-preview.com';
  const isolatedStoreDomain = deps.isolatedStoreDomain ?? 'mybaci.store';
  const enc = new TextEncoder();

  const writeJsonObject = async (key: string, value: unknown) => {
    await deps.putR2Object(
      key,
      enc.encode(JSON.stringify(value)),
      'application/json; charset=utf-8'
    );
  };

  return {
    async deployPreviewBuild(input: {
      actorUserId: string;
      merchantId: string;
      merchantSlug: string;
      release: VerifiedWorkerRelease;
      claimedRoutes: readonly string[];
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
      });

      const prefix = deployed.buildDigest.slice(0, 12);
      const descriptor: WfpTenantDescriptorPayload = {
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        scriptName: deployed.scriptName,
        buildDigest: deployed.buildDigest,
        claimedRoutes: input.claimedRoutes,
        cspAllowlist: input.release.cspGovernance.allowlist,
        edgeSwitchedAt: null,
      };
      const routingKey = `routing/previews/${input.merchantSlug}/${prefix}.json`;
      await writeJsonObject(routingKey, descriptor);
      await writeJsonObject(
        `routing/previews/${input.merchantSlug}/latest.json`,
        descriptor
      );

      return {
        ...deployed,
        previewOrigin: `https://${input.merchantSlug}--${prefix}.${previewDomain}`,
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
      supabase: SupabaseClient;
    }): Promise<WfpProductionPromotionResult> {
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
      });

      const descriptor: WfpTenantDescriptorPayload = {
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        scriptName: deployed.scriptName,
        buildDigest: deployed.buildDigest,
        claimedRoutes: input.claimedRoutes,
        cspAllowlist: input.release.cspGovernance.allowlist,
        edgeSwitchedAt: input.edgeSwitchedAt ?? null,
      };

      const slugKey = `routing/slugs/${input.merchantSlug}.json`;
      const routingKeys = [slugKey];
      await writeJsonObject(slugKey, descriptor);

      const cleanDomain = input.customDomain?.trim().toLowerCase() ?? '';
      if (cleanDomain) {
        const domainKey = `routing/domains/${cleanDomain}.json`;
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
