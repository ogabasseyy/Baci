import { sourceDigest } from '@baci/shared/experience';
import { remapReservedCatalogAssetId } from '@baci/storefront-compiler/asset-remap';
import { parseExperienceManifest } from '@/schemas/experience-manifest';
import { loadOfflineAssets } from './asset-service';
import {
  type OwnerRequestContext,
  ownerRpcArgs,
  requireExperienceOwner,
} from './authorization';
import { digestBytes } from './manifest-digest';
import {
  consumePrerenderPreview,
  type PrerenderPreviewOptions,
} from './prerender-preview';
import type { PreviewFile, PreviewVault } from './preview-service';
import { recoverEvictedWorkerPreviewRelease } from './recover-worker-preview-release';
import {
  consumeWorkerPreviewLaunch,
  normalizeWorkerCssForPreviewVault,
} from './worker-preview-launch';
export async function createPreviewLaunch(
  inputCtx: OwnerRequestContext,
  input: { buildId: string; routeId?: string },
  vault: PreviewVault,
  expectedHostOrigin?: string,
  prerender?: PrerenderPreviewOptions
) {
  const ctx = await requireExperienceOwner(inputCtx);
  const build = await ctx.supabase
    .from('experience_builds')
    .select('build_digest,job_id,host_origin')
    .eq('merchant_id', ctx.merchantId)
    .eq('id', input.buildId)
    .maybeSingle();
  if (build.error || !build.data) throw Error('NOT_FOUND');
  if (expectedHostOrigin && expectedHostOrigin !== build.data.host_origin)
    throw Error('BUILD_FAILED');
  const job = await ctx.supabase
    .from('experience_jobs')
    .select('artifact_id')
    .eq('merchant_id', ctx.merchantId)
    .eq('id', build.data.job_id)
    .maybeSingle();
  if (job.error || !job.data) throw Error('NOT_FOUND');
  const artifact = await ctx.supabase
    .from('experience_artifacts')
    .select('manifest')
    .eq('merchant_id', ctx.merchantId)
    .eq('id', job.data.artifact_id)
    .maybeSingle();
  if (artifact.error || !artifact.data) throw Error('NOT_FOUND');
  const manifest = parseExperienceManifest(artifact.data.manifest);
  const routeId = input.routeId ?? manifest.routes[0]?.path;
  if (!routeId) throw Error('NOT_FOUND');
  if (!manifest.routes.some((r) => r.path === routeId || r.view === routeId))
    throw Error('NOT_FOUND');
  let workerRelease:
    | ReturnType<
        NonNullable<PrerenderPreviewOptions['workerArtifacts']>['read']
      >
    | undefined;
  if (prerender?.workerArtifacts) {
    try {
      workerRelease = prerender.workerArtifacts.read({
        merchantId: ctx.merchantId,
        buildId: input.buildId,
        buildDigest: build.data.build_digest,
        sourceDigest: sourceDigest(manifest),
      });
    } catch (error) {
      if (
        !(error instanceof Error) ||
        error.message !== 'OUTPUT_NOT_RETAINED'
      ) {
        throw error;
      }
      workerRelease = await recoverEvictedWorkerPreviewRelease(
        ctx,
        {
          buildId: input.buildId,
          buildDigest: build.data.build_digest,
          jobId: build.data.job_id,
          hostOrigin: build.data.host_origin as string,
          manifest,
        },
        prerender
      );
    }
  }
  let files: PreviewFile[];
  if (workerRelease) {
    const occupiedIds = new Set(manifest.assets.map((a) => a.assetId));
    const reverseAssetAliases = new Map<string, string>();
    for (const asset of manifest.assets) {
      if (!asset.assetId.startsWith('catalog-product-')) continue;
      const mapped = remapReservedCatalogAssetId(asset.assetId, occupiedIds);
      occupiedIds.add(mapped);
      reverseAssetAliases.set(mapped, asset.assetId);
    }
    const normalizedJs = normalizeWorkerCssForPreviewVault(
      workerRelease.clientCode,
      workerRelease.buildDigest,
      reverseAssetAliases
    );
    const jsBytes = Buffer.from(normalizedJs, 'utf8');
    const normalizedCss = normalizeWorkerCssForPreviewVault(
      workerRelease.cssCode,
      workerRelease.buildDigest,
      reverseAssetAliases
    );
    const cssBytes = Buffer.from(normalizedCss, 'utf8');
    files = [
      {
        path: 'app.js',
        mime: 'text/javascript',
        bytes: jsBytes,
        digest: digestBytes(jsBytes),
      },
      {
        path: 'app.css',
        mime: 'text/css',
        bytes: cssBytes,
        digest: digestBytes(cssBytes),
      },
    ];
  } else {
    const bytes = await ctx.supabase
      .from('experience_build_files')
      .select('path,mime,bytes,digest')
      .eq('merchant_id', ctx.merchantId)
      .eq('build_id', input.buildId)
      .limit(2);
    if (bytes.error || bytes.data?.length !== 2) throw Error('BUILD_FAILED');
    files = bytes.data.map((f) => ({
      ...f,
      bytes: Buffer.from(f.bytes.slice(2), 'hex'),
    }));
  }
  if (manifest.assets.length) {
    const assets = await loadOfflineAssets(
      ctx,
      manifest.assets.map((a) => a.assetId)
    );
    files.push(
      ...assets.map((a) => ({
        path: `assets/${a.assetId}`,
        mime: a.mime,
        digest: a.digest,
        bytes: Buffer.from(a.bytesBase64, 'base64'),
      }))
    );
  }
  const binding = await ctx.supabase.rpc('experience_create_preview_binding', {
    ...ownerRpcArgs(ctx),
    p_build: input.buildId,
  });
  if (binding.error || typeof binding.data !== 'string')
    throw Error('NOT_FOUND');
  const ref = vault.create({
    ownerId: ctx.actorUserId,
    merchantId: ctx.merchantId,
    bindingId: binding.data,
    buildDigest: build.data.build_digest,
    files,
  });
  try {
    return {
      ...(workerRelease && prerender
        ? await consumeWorkerPreviewLaunch(
            ctx,
            {
              buildId: input.buildId,
              buildDigest: build.data.build_digest,
              manifest,
              routeId,
              ref,
              release: workerRelease,
            },
            vault,
            prerender
          )
        : prerender
          ? await consumePrerenderPreview(
              ctx,
              {
                buildId: input.buildId,
                buildDigest: build.data.build_digest,
                manifest,
                routeId,
                ref,
              },
              vault,
              prerender
            )
          : vault.consume(ctx.actorUserId, ref)),
      hostOrigin: build.data.host_origin as string,
    };
  } catch (error) {
    vault.revoke(binding.data);
    throw error;
  }
}
