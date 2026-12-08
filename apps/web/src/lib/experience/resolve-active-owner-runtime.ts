import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { createDurableWorkerReleaseArtifacts } from '../../../tools/experience-runner/durable-worker-release-artifacts';
import {
  type ExperienceOwnerRuntime,
  getExperienceOwnerRuntime,
} from './owner-runtime';
import { loadLifecycleApproval } from './publication-service';
import { createWfpExperienceBrokerFromEnv } from './wfp-broker-from-env';
import { createWfpOwnerLifecycleIntegration } from './wfp-owner-lifecycle-hooks';
import { createCloudflareR2StoragePortFromEnv } from './wfp-r2-storage-port';

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

let cachedWrapper:
  | {
      base: ExperienceOwnerRuntime;
      cacheKey: string;
      wrapped: ExperienceOwnerRuntime;
    }
  | undefined;

/**
 * Resolves the active `ExperienceOwnerRuntime` for `/api/builder-experience/preview`
 * and `/api/builder-experience/approval`.
 *
 * - Returns `undefined` (`503`) whenever no base `ExperienceOwnerRuntime` is installed
 *   so independent approval attestation is never bypassed.
 * - When `STOREFRONT_WFP_LIFECYCLE_ENABLED !== 'true'`, returns the installed base
 *   runtime unchanged.
 * - When `STOREFRONT_WFP_LIFECYCLE_ENABLED === 'true'`, composes the real Cloudflare
 *   R2 S3-compatible storage port (`createCloudflareR2StoragePortFromEnv`), the WfP
 *   lifecycle broker (`createWfpExperienceBrokerFromEnv`), and the owner lifecycle
 *   hooks (`createWfpOwnerLifecycleIntegration`) around the installed runtime, failing
 *   closed (`undefined` -> `503`) if required WfP/R2/artifact configuration is absent.
 */
export function resolveActiveExperienceOwnerRuntime(options?: {
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
}): ExperienceOwnerRuntime | undefined {
  const base = getExperienceOwnerRuntime();
  if (!base) return undefined;
  const env = options?.env ?? process.env;
  if (env.STOREFRONT_WFP_LIFECYCLE_ENABLED?.trim() !== 'true') {
    return base;
  }

  const artifactDir = env.EXPERIENCE_ARTIFACT_DIRECTORY?.trim() ?? '';
  const cacheKey = createHash('sha256')
    .update(
      JSON.stringify([
        env.CLOUDFLARE_ACCOUNT_ID ?? '',
        env.R2_STOREFRONT_BUCKET_NAME ?? '',
        env.R2_ACCESS_KEY_ID ?? env.CLOUDFLARE_R2_ACCESS_KEY_ID ?? '',
        env.R2_SECRET_ACCESS_KEY ?? env.CLOUDFLARE_R2_SECRET_ACCESS_KEY ?? '',
        env.CLOUDFLARE_SAAS_ZONE_ID ?? '',
        env.CLOUDFLARE_SAAS_ROUTE_TOKEN ?? '',
        env.CF_WFP_PREVIEW_TOKEN ?? '',
        env.CF_WFP_PROD_TOKEN ?? '',
        env.WFP_BROKER_AUDIT_TOKEN ?? '',
        env.BACI_PREVIEW_DOMAIN ?? '',
        env.BACI_ISOLATED_STORE_DOMAIN ?? '',
        artifactDir,
      ])
    )
    .digest('hex');
  if (
    !options?.fetchImpl &&
    cachedWrapper &&
    cachedWrapper.base === base &&
    cachedWrapper.cacheKey === cacheKey
  ) {
    return cachedWrapper.wrapped;
  }

  try {
    const workerArtifacts =
      base.workerArtifacts ??
      (artifactDir
        ? createDurableWorkerReleaseArtifacts(
            join(artifactDir, 'worker-releases')
          )
        : undefined);
    if (!workerArtifacts) {
      throw new Error('WFP_WORKER_ARTIFACTS_UNCONFIGURED');
    }
    const storage = createCloudflareR2StoragePortFromEnv({
      env,
      fetchImpl: options?.fetchImpl,
    });
    const broker = createWfpExperienceBrokerFromEnv({
      storage,
      env,
      fetchImpl: options?.fetchImpl,
    });
    const wfp = createWfpOwnerLifecycleIntegration({
      broker,
      workerArtifacts,
      baseCreatePreviewLaunch: base.createPreviewLaunch,
    });
    const baseApproval = base.approval;
    const readLifecycle = baseApproval?.loadLifecycle ?? loadLifecycleApproval;

    const wrapped: ExperienceOwnerRuntime = {
      ...base,
      workerArtifacts,
      createPreviewLaunch: wfp.createPreviewLaunch,
      ...(baseApproval
        ? {
            approval: {
              ...baseApproval,
              ...(baseApproval.confirmPublication
                ? {
                    confirmPublication: async (client, approvalId) => {
                      const prior = asRecord(
                        await readLifecycle(client, approvalId)
                      );
                      const receipt = await baseApproval.confirmPublication?.(
                        client,
                        approvalId
                      );
                      const finalRec = asRecord(receipt);
                      if (
                        finalRec.status === 'live' &&
                        prior.status !== 'live'
                      ) {
                        await wfp.edgeLifecycle.onConfirmedPublication(
                          client,
                          prior,
                          finalRec
                        );
                      }
                      return receipt;
                    },
                  }
                : {}),
              ...(baseApproval.confirmModeExit
                ? {
                    confirmModeExit: async (client, approvalId) => {
                      const prior = asRecord(
                        await readLifecycle(client, approvalId)
                      );
                      const receipt = await baseApproval.confirmModeExit?.(
                        client,
                        approvalId
                      );
                      if (
                        prior.effect !== 'draft-only' &&
                        prior.status !== 'legacy'
                      ) {
                        await wfp.edgeLifecycle.onConfirmedModeExit(
                          client,
                          prior,
                          asRecord(receipt)
                        );
                      }
                      return receipt;
                    },
                  }
                : {}),
            },
          }
        : {}),
    };
    if (!options?.fetchImpl) {
      cachedWrapper = { base, cacheKey, wrapped };
    }
    return wrapped;
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'wfp_owner_runtime_resolution_failed',
        code: err instanceof Error ? err.message : 'unknown_error',
      })
    );
    return undefined;
  }
}
