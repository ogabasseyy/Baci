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

export interface WorkerCompilerSettings {
  merchantSlug: string;
  mode?: 'composable' | 'full-code';
  hostOrigin?: string;
  previewOrigin?: string;
  artifacts: WorkerReleaseArtifacts;
}

/**
 * Compiles and independently reproduces a zero-binding Worker release inside the
 * credential-free runsc Node 24 sandbox before build finalization.
 */
export async function compileVerifiedWorkerCandidate(
  execute: typeof runLocalQualification,
  manifest: ExperienceManifest,
  settings: WorkerCompilerSettings
): Promise<{
  release: VerifiedWorkerRelease;
  firstJobId: string;
  independentJobId: string;
}> {
  const payload = {
    manifest,
    merchantSlug: settings.merchantSlug,
    mode: settings.mode ?? 'full-code',
    ...(settings.hostOrigin ? { hostOrigin: settings.hostOrigin } : {}),
    ...(settings.previewOrigin
      ? { previewOrigin: settings.previewOrigin }
      : {}),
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
