import type { ExperienceManifest } from '@baci/shared/experience';
import { loadOwnerPreviewBootstrap } from '../../../tools/builder-pilot/runtime/bootstrap';
import { captureExperience } from '../../../tools/experience-runner/capture-route';
import type { QualificationExecutor } from '../../../tools/experience-runner/local-oci-executor';
import { packPrivateBuild } from '../../../tools/experience-runner/private-build-payload';
import { loadOfflineAssets } from './asset-service';
import type { ExperienceContext } from './authorization';
import { verifyCompiledCandidate } from './compiled-candidate';
import { digestBytes } from './manifest-digest';

// Only a bounded raster crosses the mobile boundary. No merchant code runs in the app.
export async function captureMobileDraft(
  ctx: ExperienceContext,
  manifest: ExperienceManifest,
  execute: QualificationExecutor,
  hostOrigin: string,
  profile?: 'production',
  page?: string
) {
  const home = page
    ? manifest.routes.find((r) => r.path === page)
    : (manifest.routes.find((r) => r.view === 'home') ?? manifest.routes[0]);
  if (!home) throw Error('NO_ROUTE');
  const bootstrap = await loadOwnerPreviewBootstrap(ctx, manifest, home.path);
  const assets = manifest.assets.length
    ? await loadOfflineAssets(
        ctx,
        manifest.assets.map((a) => a.assetId)
      )
    : [];
  const built = await execute(
    'prerender-build',
    packPrivateBuild(manifest, hostOrigin, profile)
  );
  const bundle = verifyCompiledCandidate(
    (built.output as { client: unknown }).client
  );
  const result = await captureExperience(
    {
      manifest,
      hostOrigin,
      bundle,
      bootstrap,
      assets,
      engine: 'chromium',
      width: 390,
      assetsDigest: digestBytes(JSON.stringify(assets)),
    },
    execute
  );
  return result.evidence.bytes.toString('base64');
}
