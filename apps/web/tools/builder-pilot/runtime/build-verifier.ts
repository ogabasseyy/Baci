import {
  type ExperienceManifest,
  type PublicBootstrap,
  sourceDigest,
} from '@baci/shared/experience';
import type { z } from 'zod';
import { loadOfflineAssets } from '@/lib/experience/asset-service';
import {
  type OwnerRequestContext,
  requireExperienceOwner,
} from '@/lib/experience/authorization';
import { assertCandidatePerformanceBudget } from '@/lib/experience/candidate-performance-budget';
import { compileVerifiedWorkerCandidate } from '@/lib/experience/compile-worker-release-step';
import {
  productionDeliveryOrigins,
  productionOrigin,
} from '@/lib/experience/production-origins';
import { qualifyBuildRender } from '@/lib/experience/qualify-build-render';
import { createExperienceRepository } from '@/lib/experience/repository';
import { createWorkerReleaseArtifacts } from '@/lib/experience/worker-release-artifacts';
import { verifierReceipt } from '@/schemas/builder-pilot-verifier';
import { parseExperienceManifest } from '@/schemas/experience-manifest';
import type { runLocalQualification } from '../../experience-runner/local-oci-executor';
import { unpackPrerenderBuild } from '../../experience-runner/prerender-artifacts';
import { packPrivateBuild } from '../../experience-runner/private-build-payload';

/** Separately trusted verifier: re-reads source and independently runs qualification. */
export function createIndependentBuildVerifier(settings: {
  execute(
    kind: Parameters<typeof runLocalQualification>[0],
    payload: unknown,
    signal?: AbortSignal
  ): ReturnType<typeof runLocalQualification>;
  bootstrap(
    ctx: OwnerRequestContext,
    manifest: ExperienceManifest,
    routeId: string
  ): Promise<PublicBootstrap>;
  canonicalBase(
    slug: string,
    client: OwnerRequestContext['supabase']
  ): string | Promise<string>;
  previewOrigin: string;
  executionOrigin: string;
  record(receipt: z.infer<typeof verifierReceipt>): Promise<void>;
}) {
  return async (
    inputCtx: OwnerRequestContext,
    value: unknown,
    signal?: AbortSignal
  ) => {
    signal?.throwIfAborted();
    const execute: typeof runLocalQualification = async (kind, payload) => {
      signal?.throwIfAborted();
      const result = await settings.execute(kind, payload, signal);
      signal?.throwIfAborted();
      return result;
    };
    const input = verifierReceipt.parse(value);
    const hostOrigin = productionOrigin(input.hostOrigin);
    productionDeliveryOrigins({
      executionOrigin: settings.executionOrigin,
      hostOrigins: [hostOrigin, settings.previewOrigin],
    });
    const ctx = await requireExperienceOwner(inputCtx);
    signal?.throwIfAborted();
    if (input.merchantId !== ctx.merchantId) throw Error('BUILD_FAILED');
    const repo = createExperienceRepository(ctx);
    const job = await repo.loadOwnedJob(input.jobId);
    const currentAttempt = (row: typeof job) =>
      row.status === 'running' &&
      row.attempt_nonce === input.attemptNonce &&
      row.source_digest === job.source_digest &&
      Date.parse(row.expires_at) > Date.now() &&
      Date.parse(row.lease_expires_at ?? '') > Date.now();
    if (!currentAttempt(job)) throw Error('BUILD_FAILED');
    signal?.throwIfAborted();
    const merchant = await ctx.supabase
      .from('merchants')
      .select('slug')
      .eq('id', ctx.merchantId)
      .maybeSingle();
    if (merchant.error || typeof merchant.data?.slug !== 'string')
      throw Error('BUILD_FAILED');
    signal?.throwIfAborted();
    const canonical = new URL(
      await settings.canonicalBase(merchant.data.slug, ctx.supabase)
    );
    if (
      canonical.username ||
      canonical.password ||
      canonical.search ||
      canonical.hash ||
      canonical.origin !== hostOrigin
    )
      throw Error('BUILD_FAILED');
    signal?.throwIfAborted();
    const source = await ctx.supabase
      .from('experience_artifacts')
      .select('manifest')
      .eq('merchant_id', ctx.merchantId)
      .eq('id', job.artifact_id)
      .maybeSingle();
    if (source.error || !source.data) throw Error('BUILD_FAILED');
    const manifest = parseExperienceManifest(source.data.manifest);
    if (sourceDigest(manifest) !== job.source_digest)
      throw Error('BUILD_FAILED');
    const route = manifest.routes[0];
    if (!route) throw Error('BUILD_FAILED');
    signal?.throwIfAborted();
    const bootstrap = await settings.bootstrap(ctx, manifest, route.view);
    const payload = packPrivateBuild(
      manifest,
      hostOrigin,
      'production',
      settings.previewOrigin
    );
    const first = unpackPrerenderBuild(
      (await execute('prerender-build', payload)).output
    );
    const second = unpackPrerenderBuild(
      (await execute('prerender-build', payload)).output
    );
    if (
      first.client.digest !== input.buildDigest ||
      first.client.hostOrigin !== hostOrigin ||
      second.client.digest !== first.client.digest ||
      second.renderer.digest !== first.renderer.digest
    )
      throw Error('BUILD_FAILED');
    const assets = manifest.assets.length
      ? await loadOfflineAssets(
          ctx,
          manifest.assets.map((item) => item.assetId)
        )
      : [];
    assertCandidatePerformanceBudget({
      javascript: first.client.javascript,
      css: first.client.css,
      assets,
    });
    const rendered = (
      await execute('prerender', {
        javascript: first.renderer.javascript,
        bootstrap,
      })
    ).output;
    if (
      !rendered ||
      typeof rendered !== 'object' ||
      !('format' in rendered) ||
      rendered.format !== 'baci-prerender/v1' ||
      !('html' in rendered) ||
      typeof rendered.html !== 'string'
    )
      throw Error('BUILD_FAILED');
    assertCandidatePerformanceBudget({
      javascript: '',
      css: '',
      ssrHtml: rendered.html,
      assets: [],
    });
    await qualifyBuildRender({
      execute,
      candidate: first.client,
      independentOutput: second.client,
      readCandidate: () => first.client,
      manifest,
      bootstrap,
      assets,
      hostOrigins: [...new Set([hostOrigin, settings.previewOrigin])],
    });
    const workerHostname = new URL(hostOrigin).hostname;
    const previewWorker =
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.baci-preview\.com$/.test(
        workerHostname
      );
    const worker = await compileVerifiedWorkerCandidate(execute, manifest, {
      merchantSlug: merchant.data.slug,
      mode: 'full-code',
      ...(hostOrigin === `https://${merchant.data.slug}.mybaci.store` ||
      previewWorker
        ? { hostOrigin }
        : {}),
      previewOrigin: settings.previewOrigin,
      artifacts: createWorkerReleaseArtifacts(),
    });
    if (worker.release.buildDigest !== input.workerBuildDigest)
      throw Error('BUILD_FAILED');
    signal?.throwIfAborted();
    await requireExperienceOwner(ctx);
    signal?.throwIfAborted();
    if (!currentAttempt(await repo.loadOwnedJob(job.id)))
      throw Error('BUILD_FAILED');
    signal?.throwIfAborted();
    const latestCanonical = new URL(
      await settings.canonicalBase(merchant.data.slug, ctx.supabase)
    );
    if (
      latestCanonical.username ||
      latestCanonical.password ||
      latestCanonical.search ||
      latestCanonical.hash ||
      latestCanonical.origin !== hostOrigin
    )
      throw Error('BUILD_FAILED');
    signal?.throwIfAborted();
    try {
      await settings.record(input);
    } catch (error) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== '23505'
      )
        throw error;
      const existing = await ctx.supabase
        .from('experience_evidence')
        .select('id')
        .eq('merchant_id', input.merchantId)
        .eq('job_id', input.jobId)
        .eq('attempt_nonce', input.attemptNonce)
        .eq('build_digest', input.buildDigest)
        .eq('receipt_digest', input.receiptDigest)
        .eq('host_origin', input.hostOrigin)
        .eq('worker_build_digest', input.workerBuildDigest)
        .maybeSingle();
      if (existing.error || !existing.data?.id) throw error;
      await requireExperienceOwner(ctx);
    }
  };
}
