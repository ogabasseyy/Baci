import type {
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import { sourceDigest } from '@baci/shared/experience';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type QualificationExecutor,
  runLocalQualification,
} from '../../../tools/experience-runner/local-oci-executor';
import type { LocalPrerenderArtifacts } from '../../../tools/experience-runner/prerender-artifacts';
import {
  type ExperienceContext,
  requireExperienceOwner,
} from './authorization';
import type { WorkerCompilerSettings } from './compile-worker-release-step';
import type { PreviewVault } from './preview-service';
import { createPrivatePrerenderDocument } from './private-prerender-document';
import { buildPublicBootstrap } from './public-bootstrap';
import type { WorkerReleaseArtifacts } from './worker-release-artifacts';
export interface PrerenderPreviewOptions {
  artifacts: LocalPrerenderArtifacts;
  workerArtifacts?: WorkerReleaseArtifacts;
  workerCompiler?: Omit<WorkerCompilerSettings, 'artifacts'>;
  anonClient?: SupabaseClient;
  executionOrigin?: string;
  previewOrigin?: string;
  merchantSlug?: string;
  renderTimeoutMs?: number;
  bootstrap(
    ctx: ExperienceContext,
    manifest: ExperienceManifest,
    routeId: string
  ): Promise<PublicBootstrap>;
  execute?: QualificationExecutor;
}
export async function consumePrerenderPreview(
  ctx: ExperienceContext,
  input: {
    buildId: string;
    buildDigest: string;
    manifest: ExperienceManifest;
    routeId: string;
    ref: string;
  },
  vault: PreviewVault,
  options: PrerenderPreviewOptions
) {
  const renderer = options.artifacts.read({
    merchantId: ctx.merchantId,
    buildId: input.buildId,
    buildDigest: input.buildDigest,
    sourceDigest: sourceDigest(input.manifest),
  });
  let bootstrap: PublicBootstrap | undefined;
  const launch = await vault.consumePrerender(
    ctx.actorUserId,
    input.ref,
    async (resources) => {
      const fresh = await options.bootstrap(ctx, input.manifest, input.routeId);
      bootstrap = {
        ...buildPublicBootstrap(
          fresh.route,
          fresh.catalog,
          input.manifest.capabilities,
          fresh.currency,
          options.merchantSlug ?? fresh.merchantSlug
        ),
        assets: Object.fromEntries(
          resources
            .filter((r) => r.path.startsWith('assets/'))
            .map((r) => [r.path.slice(7), r.url])
        ),
      };
      const proof = await (options.execute ?? runLocalQualification)(
        'prerender',
        { javascript: renderer.javascript, bootstrap }
      );
      const result = proof.output;
      if (
        !result ||
        typeof result !== 'object' ||
        !('format' in result) ||
        result.format !== 'baci-prerender/v1' ||
        !('html' in result) ||
        typeof result.html !== 'string'
      )
        throw Error('BUILD_FAILED');
      const document = createPrivatePrerenderDocument(
        result.html,
        bootstrap,
        resources,
        { executionOrigin: options.executionOrigin }
      );
      await requireExperienceOwner(ctx);
      return document;
    }
  );
  if (!bootstrap) throw Error('BUILD_FAILED');
  return { ...launch, bootstrap, renderMode: 'prerender' as const };
}
