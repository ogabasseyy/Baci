import type { ExperienceManifest } from '@baci/shared/experience';
import type { runLocalQualification } from '../../../tools/experience-runner/local-oci-executor';
import {
  type OwnerRequestContext,
  requireExperienceOwner,
} from './authorization';
import {
  type VerifiedWorkerRelease,
  verifyCompiledWorkerRelease,
} from './verify-worker-release';
import type {
  WorkerReleaseArtifacts,
  WorkerReleaseBinding,
} from './worker-release-artifacts';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface WorkerCompilerSettings {
  merchantId?: string;
  merchantSlug: string;
  mode?: 'composable' | 'full-code';
  hostOrigin?: string;
  previewOrigin?: string;
  declaredAssetHashes?: Readonly<Record<string, string>>;
  artifacts: WorkerReleaseArtifacts;
}

export interface WorkerCompileRuntimeContext {
  merchantId?: string;
  offlineAssets?: ReadonlyArray<{ assetId: string; digest: string }>;
  requireUuid?: boolean;
}

export function resolveCompilerMerchantId(
  ctxMerchantId?: string,
  configuredMerchantId?: string,
  requireUuid = false
): string | undefined {
  if (
    ctxMerchantId &&
    configuredMerchantId &&
    configuredMerchantId.toLowerCase() !== ctxMerchantId.toLowerCase()
  ) {
    throw new Error('BUILD_FAILED');
  }
  const candidate = configuredMerchantId ?? ctxMerchantId;
  if (candidate && UUID_RE.test(candidate)) {
    return candidate.toLowerCase();
  }
  if (requireUuid) {
    throw new Error('BUILD_FAILED');
  }
  return undefined;
}

/**
 * Compiles and independently reproduces a zero-binding Worker release inside the
 * credential-free runsc Node 24 sandbox before build finalization.
 */
export async function compileVerifiedWorkerCandidate(
  execute: typeof runLocalQualification,
  manifest: ExperienceManifest,
  settings: WorkerCompilerSettings,
  runtimeContext?: WorkerCompileRuntimeContext
): Promise<{
  release: VerifiedWorkerRelease;
  firstJobId: string;
  independentJobId: string;
}> {
  const effectiveMerchantId = resolveCompilerMerchantId(
    runtimeContext?.merchantId,
    settings.merchantId,
    runtimeContext?.requireUuid ?? false
  );
  const declaredAssetHashes =
    settings.declaredAssetHashes ??
    (runtimeContext?.offlineAssets && runtimeContext.offlineAssets.length > 0
      ? Object.fromEntries(
          runtimeContext.offlineAssets.map((a) => [
            a.assetId,
            a.digest.toLowerCase(),
          ])
        )
      : undefined);
  const payload = {
    manifest,
    ...(effectiveMerchantId ? { merchantId: effectiveMerchantId } : {}),
    merchantSlug: settings.merchantSlug,
    mode: settings.mode ?? 'full-code',
    ...(settings.hostOrigin ? { hostOrigin: settings.hostOrigin } : {}),
    ...(settings.previewOrigin
      ? { previewOrigin: settings.previewOrigin }
      : {}),
    ...(declaredAssetHashes ? { declaredAssetHashes } : {}),
  };
  const first = await execute('storefront-worker-build', payload);
  const independent = await execute('storefront-worker-build', payload);
  const verifiedFirst = verifyCompiledWorkerRelease(first.output);
  const verifiedIndependent = verifyCompiledWorkerRelease(independent.output);
  if (
    verifiedFirst.buildDigest !== verifiedIndependent.buildDigest ||
    verifiedFirst.sourceDigest !== verifiedIndependent.sourceDigest ||
    verifiedFirst.workerCode !== verifiedIndependent.workerCode ||
    verifiedFirst.clientCode !== verifiedIndependent.clientCode ||
    verifiedFirst.cssCode !== verifiedIndependent.cssCode
  ) {
    throw new Error('BUILD_FAILED');
  }
  return {
    release: verifiedFirst,
    firstJobId: first.jobId,
    independentJobId: independent.jobId,
  };
}

export function compileOptionalWorkerCandidate(
  execute: typeof runLocalQualification,
  manifest: ExperienceManifest,
  settings: WorkerCompilerSettings | undefined,
  runtimeContext: WorkerCompileRuntimeContext
) {
  if (!settings) return Promise.resolve(undefined);
  return compileVerifiedWorkerCandidate(
    execute,
    manifest,
    settings,
    runtimeContext
  );
}

export function workerEvidenceMetadata(
  verified: { release: VerifiedWorkerRelease } | undefined
): { workerBuildDigest?: string } {
  return verified ? { workerBuildDigest: verified.release.buildDigest } : {};
}

export function workerReceiptMetadata(
  verified:
    | {
        release: VerifiedWorkerRelease;
        firstJobId: string;
        independentJobId: string;
      }
    | undefined
): { workerBuildDigest?: string; workerJobs?: [string, string] } {
  if (!verified) return {};
  return {
    workerBuildDigest: verified.release.buildDigest,
    workerJobs: [verified.firstJobId, verified.independentJobId],
  };
}

const ISOLATED_PREVIEW_ORIGIN_RE =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.baci-preview\.com$/;

export function stripWorkerCompilerArtifacts(
  settings: WorkerCompilerSettings
): Omit<WorkerCompilerSettings, 'artifacts'> {
  const { artifacts: _ignored, ...rest } = settings;
  return rest;
}

export async function resolvePipelineWorkerCompiler(options: {
  ctx: OwnerRequestContext;
  profile: 'local-synthetic' | 'production';
  explicit?: WorkerCompilerSettings;
  configuredSlug?: string;
  hostOrigin: string;
  previewOrigin?: string;
  workerArtifacts: WorkerReleaseArtifacts;
  resolveSlug: (ctx: OwnerRequestContext) => Promise<string>;
}): Promise<WorkerCompilerSettings> {
  const merchantId = resolveCompilerMerchantId(
    options.ctx.merchantId,
    options.explicit?.merchantId,
    options.profile === 'production'
  );
  if (options.explicit) {
    const expected = `https://${options.explicit.merchantSlug}.mybaci.store`;
    if (
      (options.explicit.mode ?? 'full-code') === 'full-code' &&
      options.explicit.hostOrigin &&
      options.explicit.hostOrigin !== expected &&
      !ISOLATED_PREVIEW_ORIGIN_RE.test(options.explicit.hostOrigin)
    ) {
      throw new Error('INVALID_WORKER_ORIGIN');
    }
    return { ...options.explicit, ...(merchantId ? { merchantId } : {}) };
  }
  const merchantSlug =
    options.configuredSlug ?? (await options.resolveSlug(options.ctx));
  const expectedStoreOrigin = `https://${merchantSlug}.mybaci.store`;
  const workerHostOrigin =
    options.hostOrigin === expectedStoreOrigin ||
    ISOLATED_PREVIEW_ORIGIN_RE.test(options.hostOrigin)
      ? options.hostOrigin
      : undefined;
  return {
    ...(merchantId ? { merchantId } : {}),
    merchantSlug,
    mode: 'full-code',
    ...(workerHostOrigin ? { hostOrigin: workerHostOrigin } : {}),
    previewOrigin: options.previewOrigin ?? options.hostOrigin,
    artifacts: options.workerArtifacts,
  };
}

export async function retainVerifiedWorkerCandidate(
  ctx: OwnerRequestContext,
  binding: WorkerReleaseBinding,
  verified: { release: VerifiedWorkerRelease } | undefined,
  settings: WorkerCompilerSettings | undefined
): Promise<void> {
  if (!verified || !settings) return;
  await requireExperienceOwner(ctx);
  settings.artifacts.retain({ ...binding, release: verified.release });
}
