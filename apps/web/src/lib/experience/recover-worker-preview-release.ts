import type { ExperienceManifest } from '@baci/shared/experience';
import { sourceDigest } from '@baci/shared/experience';
import { runLocalQualification } from '../../../tools/experience-runner/local-oci-executor';
import { loadOfflineAssets } from './asset-service';
import {
  type ExperienceContext,
  requireExperienceOwner,
} from './authorization';
import {
  compileVerifiedWorkerCandidate,
  type WorkerCompilerSettings,
} from './compile-worker-release-step';
import type { PrerenderPreviewOptions } from './prerender-preview';
import type { VerifiedWorkerRelease } from './verify-worker-release';
import { resolveOwnedMerchantSlug } from './worker-preview-launch';

const ISOLATED_PREVIEW_ORIGIN_RE =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.baci-preview\.com$/;
const MAX_MERCHANT_CONCURRENT_RECOVERIES = 2;
const MAX_TOTAL_CONCURRENT_RECOVERIES = 16;

const pendingRecoveries = new Map<
  string,
  { merchantId: string; promise: Promise<VerifiedWorkerRelease> }
>();

/**
 * Resolves an `OUTPUT_NOT_RETAINED` miss on `prerender.workerArtifacts`:
 * - If `experience_evidence.worker_build_digest` is `null`, returns `undefined`
 *   so explicit legacy-only builds continue through the legacy prerender path.
 * - If `worker_build_digest` records a 64-hex Worker digest, recompiles the
 *   verified Worker candidate, enforces exact digest match, retains it back
 *   into `workerArtifacts`, and returns the recovered Worker release.
 * - Fails closed (`BUILD_FAILED`) if evidence is missing/malformed or drifted.
 */
export async function recoverEvictedWorkerPreviewRelease(
  ctx: ExperienceContext,
  input: {
    buildId: string;
    buildDigest: string;
    jobId: string;
    hostOrigin: string;
    manifest: ExperienceManifest;
  },
  prerender: PrerenderPreviewOptions
): Promise<VerifiedWorkerRelease | undefined> {
  const workerArtifacts = prerender.workerArtifacts;
  if (!workerArtifacts) return undefined;

  const jobRes = await ctx.supabase
    .from('experience_jobs')
    .select('attempt_nonce,status,source_digest')
    .eq('merchant_id', ctx.merchantId)
    .eq('id', input.jobId)
    .maybeSingle();
  if (jobRes.error || !jobRes.data) throw new Error('BUILD_FAILED');
  const { attempt_nonce, status, source_digest } = jobRes.data as {
    attempt_nonce?: unknown;
    status?: unknown;
    source_digest?: unknown;
  };
  if (
    status !== 'finalized' ||
    typeof attempt_nonce !== 'string' ||
    !attempt_nonce ||
    source_digest !== sourceDigest(input.manifest)
  ) {
    throw new Error('BUILD_FAILED');
  }

  const evidenceRes = await ctx.supabase
    .from('experience_evidence')
    .select('worker_build_digest')
    .eq('merchant_id', ctx.merchantId)
    .eq('job_id', input.jobId)
    .eq('attempt_nonce', attempt_nonce)
    .eq('build_digest', input.buildDigest)
    .maybeSingle();
  if (evidenceRes.error || !evidenceRes.data) throw new Error('BUILD_FAILED');
  const recorded = (evidenceRes.data as { worker_build_digest?: unknown })
    .worker_build_digest;
  if (recorded === null) return undefined;
  if (typeof recorded !== 'string' || !/^[a-f0-9]{64}$/.test(recorded)) {
    throw new Error('BUILD_FAILED');
  }

  const binding = {
    merchantId: ctx.merchantId,
    buildId: input.buildId,
    buildDigest: input.buildDigest,
    sourceDigest: sourceDigest(input.manifest),
  };
  const key = JSON.stringify([
    ctx.merchantId,
    input.buildId,
    attempt_nonce,
    ctx.actorUserId,
    recorded,
  ]);
  let active = pendingRecoveries.get(key)?.promise;
  if (!active) {
    let merchantPending = 0;
    for (const entry of pendingRecoveries.values()) {
      if (entry.merchantId === ctx.merchantId) merchantPending += 1;
    }
    if (
      merchantPending >= MAX_MERCHANT_CONCURRENT_RECOVERIES ||
      pendingRecoveries.size >= MAX_TOTAL_CONCURRENT_RECOVERIES
    ) {
      throw new Error('QUOTA_EXCEEDED');
    }
    active = (async () => {
      await requireExperienceOwner(ctx);
      let compilerSettings: WorkerCompilerSettings;
      if (prerender.workerCompiler) {
        compilerSettings = {
          ...prerender.workerCompiler,
          artifacts: workerArtifacts,
        };
      } else {
        const merchantSlug =
          prerender.merchantSlug ?? (await resolveOwnedMerchantSlug(ctx));
        const expectedStoreOrigin = `https://${merchantSlug}.mybaci.store`;
        const workerHostOrigin =
          input.hostOrigin === expectedStoreOrigin ||
          ISOLATED_PREVIEW_ORIGIN_RE.test(input.hostOrigin)
            ? input.hostOrigin
            : undefined;
        compilerSettings = {
          merchantSlug,
          mode: 'full-code',
          ...(workerHostOrigin ? { hostOrigin: workerHostOrigin } : {}),
          previewOrigin: prerender.previewOrigin ?? input.hostOrigin,
          artifacts: workerArtifacts,
        };
      }
      const offlineAssets =
        input.manifest.assets.length > 0
          ? await loadOfflineAssets(
              ctx,
              input.manifest.assets.map((a) => a.assetId)
            )
          : [];
      const recovered = await compileVerifiedWorkerCandidate(
        prerender.execute ?? runLocalQualification,
        input.manifest,
        compilerSettings,
        { merchantId: ctx.merchantId, offlineAssets }
      );
      if (recovered.release.buildDigest !== recorded) {
        throw new Error('BUILD_FAILED');
      }
      await requireExperienceOwner(ctx);
      const currentJob = await ctx.supabase
        .from('experience_jobs')
        .select('status,attempt_nonce')
        .eq('merchant_id', ctx.merchantId)
        .eq('id', input.jobId)
        .maybeSingle();
      if (
        currentJob.error ||
        !currentJob.data ||
        currentJob.data.status !== 'finalized' ||
        currentJob.data.attempt_nonce !== attempt_nonce
      ) {
        throw new Error('BUILD_FAILED');
      }
      workerArtifacts.retain({ ...binding, release: recovered.release });
      return recovered.release;
    })();
    pendingRecoveries.set(key, { merchantId: ctx.merchantId, promise: active });
    const clear = () => {
      if (pendingRecoveries.get(key)?.promise === active) {
        pendingRecoveries.delete(key);
      }
    };
    void active.then(clear, clear);
  }
  return active;
}
