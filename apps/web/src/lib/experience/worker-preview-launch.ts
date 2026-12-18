import { randomBytes } from 'node:crypto';
import type {
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import { remapReservedCatalogAssetId } from '@baci/storefront-compiler/asset-remap';
import type { SupabaseClient } from '@supabase/supabase-js';
import { startWorkerPreviewHarness } from '../../../tools/experience-runner/worker-preview-harness';
import {
  type ExperienceContext,
  requireExperienceOwner,
} from './authorization';
import type { PreviewVault } from './preview-service';
import { buildPublicBootstrap } from './public-bootstrap';
import type { VerifiedWorkerRelease } from './verify-worker-release';
import { createBootstrapEdgeCatalogClient } from './worker-preview-catalog-client';
import {
  type CatalogImageFetcher,
  retainWorkerPreviewCatalogImages,
} from './worker-preview-catalog-images';
import { createWorkerPreviewSessionRegistry } from './worker-preview-session-registry';
import {
  injectWorkerPreviewBootstrapState,
  normalizeWorkerCssForPreviewVault,
  resolveOwnedMerchantSlug,
  rewriteWorkerPreviewAssetUrls,
  snapshotWorkerPreviewCatalog,
} from './worker-preview-state';

export {
  createBootstrapEdgeCatalogClient,
  createWorkerPreviewSessionRegistry,
  normalizeWorkerCssForPreviewVault,
  resolveOwnedMerchantSlug,
  rewriteWorkerPreviewAssetUrls,
};

type ActiveWorkerPreviewHarness = Awaited<
  ReturnType<typeof startWorkerPreviewHarness>
>;

export async function consumeWorkerPreviewLaunch(
  ctx: ExperienceContext,
  input: {
    buildId: string;
    buildDigest: string;
    manifest: ExperienceManifest;
    routeId: string;
    ref: string;
    release: VerifiedWorkerRelease;
  },
  vault: PreviewVault,
  options: {
    merchantSlug?: string;
    anonClient?: SupabaseClient;
    renderTimeoutMs?: number;
    fetchCatalogImage?: CatalogImageFetcher;
    bootstrap(
      ctx: ExperienceContext,
      manifest: ExperienceManifest,
      routeId: string
    ): Promise<PublicBootstrap>;
  }
) {
  const deadlineMs = options.renderTimeoutMs ?? 5000;
  let bootstrap: PublicBootstrap | undefined;
  const declaredAssetIds = new Set(input.manifest.assets.map((a) => a.assetId));
  const launch = await vault.consumePrerender(
    ctx.actorUserId,
    input.ref,
    async (resources, registerAsset) => {
      const fresh = await options.bootstrap(ctx, input.manifest, input.routeId);
      const merchantSlug =
        options.merchantSlug ?? (await resolveOwnedMerchantSlug(ctx));
      const assetEntries = Object.fromEntries(
        resources
          .filter((r) => r.path.startsWith('assets/'))
          .map((r) => [r.path.slice(7), r.url])
      );
      const occupiedIds = new Set(declaredAssetIds);
      for (const asset of input.manifest.assets) {
        if (!asset.assetId.startsWith('catalog-product-')) continue;
        const mapped = remapReservedCatalogAssetId(asset.assetId, occupiedIds);
        occupiedIds.add(mapped);
        declaredAssetIds.add(mapped);
        if (assetEntries[asset.assetId]) {
          assetEntries[mapped] = assetEntries[asset.assetId];
        }
      }
      bootstrap = {
        ...buildPublicBootstrap(
          fresh.route,
          fresh.catalog,
          input.manifest.capabilities,
          fresh.currency,
          merchantSlug
        ),
        assets: assetEntries,
      };
      const serverBootstrap: PublicBootstrap = {
        ...bootstrap,
        catalog: fresh.catalog,
      };
      const catalogClient =
        options.anonClient ??
        createBootstrapEdgeCatalogClient(
          ctx.merchantId,
          serverBootstrap,
          ctx.supabase
        );
      const js = resources.find((r) => r.path === 'app.js');
      const css = resources.find((r) => r.path === 'app.css');
      if (!js) throw new Error('BUILD_FAILED');

      const previewToken = `prv_${randomBytes(24).toString('hex')}`;
      let harness: ActiveWorkerPreviewHarness;
      try {
        // Owner previews render in-process with a server-only bearer.
        harness = await startWorkerPreviewHarness({
          merchantId: ctx.merchantId,
          merchantSlug,
          ownerUserId: ctx.actorUserId,
          previewToken,
          release: input.release,
          dispatchTimeoutMs: deadlineMs,
          anonClient: catalogClient,
          requireActorHeader: Boolean(ctx.actorUserId),
        });
      } catch {
        throw new Error('BUILD_FAILED');
      }
      let workerHtml: string;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const canonicalPath = bootstrap.route.canonicalPath.startsWith('/')
          ? bootstrap.route.canonicalPath
          : '/';
        workerHtml = await Promise.race([
          (async () => {
            const res = await harness.fetch(
              new Request(
                `https://${merchantSlug}.mybaci.store${canonicalPath}`,
                {
                  headers: {
                    authorization: `Bearer ${previewToken}`,
                    ...(ctx.actorUserId
                      ? { 'x-baci-preview-actor': ctx.actorUserId }
                      : {}),
                  },
                }
              )
            );
            if (res.status >= 500) throw new Error('BUILD_FAILED');
            return res.text();
          })(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              void harness.close().catch(() => undefined);
              reject(new Error('BUILD_FAILED'));
            }, deadlineMs);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
        await harness.close().catch(() => undefined);
      }
      if (!workerHtml.includes('id="root"')) throw new Error('BUILD_FAILED');

      const safeJsUrl = new URL(js.url).href;
      let rewritten = workerHtml
        .replace(
          /<meta\s+name="robots"\s+content="index,\s*follow"\s*\/?>/i,
          '<meta name="robots" content="noindex, nofollow" />'
        )
        .replaceAll(
          `src="${input.release.assets.clientAssetPath}"`,
          `defer src="${safeJsUrl}"`
        )
        .replaceAll(
          `href="${input.release.assets.clientAssetPath}"`,
          `href="${safeJsUrl}"`
        );
      if (css) {
        const safeCssUrl = new URL(css.url).href;
        rewritten = rewritten
          .replaceAll(
            `href="${input.release.assets.cssAssetPath}"`,
            `href="${safeCssUrl}"`
          )
          .replaceAll(
            `src="${input.release.assets.cssAssetPath}"`,
            `src="${safeCssUrl}"`
          );
      }
      rewritten = rewriteWorkerPreviewAssetUrls(
        rewritten,
        merchantSlug,
        input.release.buildDigest,
        assetEntries
      );
      const previewCatalog = await snapshotWorkerPreviewCatalog(
        ctx,
        serverBootstrap,
        assetEntries,
        catalogClient,
        { deadlineMs: Math.min(Math.max(deadlineMs, 250), 3500) }
      );
      rewritten = await retainWorkerPreviewCatalogImages({
        html: rewritten,
        previewCatalog,
        assetEntries,
        declaredAssetIds,
        registerAsset,
        fetchCatalogImage: options.fetchCatalogImage,
      });
      rewritten = injectWorkerPreviewBootstrapState(
        rewritten,
        previewCatalog,
        assetEntries,
        bootstrap.currency
      );
      await requireExperienceOwner(ctx);
      return rewritten;
    }
  );
  if (!bootstrap) throw new Error('BUILD_FAILED');
  return { ...launch, bootstrap, renderMode: 'worker' as const };
}
