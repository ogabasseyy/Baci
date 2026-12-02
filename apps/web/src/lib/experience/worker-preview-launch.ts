import { randomBytes } from 'node:crypto';
import type {
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type PreviewDeclaredAsset,
  startWorkerPreviewHarness,
} from '../../../tools/experience-runner/worker-preview-harness';
import {
  type ExperienceContext,
  requireExperienceOwner,
} from './authorization';
import type { PreviewVault } from './preview-service';
import { buildPublicBootstrap } from './public-bootstrap';
import type { VerifiedWorkerRelease } from './verify-worker-release';
import { createBootstrapEdgeCatalogClient } from './worker-preview-catalog-client';
import type { WorkerReleaseArtifacts } from './worker-release-artifacts';

export { createBootstrapEdgeCatalogClient };

type ActiveWorkerPreviewHarness = Awaited<
  ReturnType<typeof startWorkerPreviewHarness>
>;

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export async function resolveOwnedMerchantSlug(
  ctx: Pick<ExperienceContext, 'merchantId' | 'supabase'>
): Promise<string> {
  const merchant = await ctx.supabase
    .from('merchants')
    .select('slug')
    .eq('id', ctx.merchantId)
    .maybeSingle();
  const slug = merchant.data?.slug;
  if (merchant.error || typeof slug !== 'string' || !SLUG_RE.test(slug)) {
    throw new Error('NOT_FOUND');
  }
  return slug;
}

export function normalizeWorkerCssForPreviewVault(
  cssCode: string,
  workerBuildDigest: string
): string {
  const expected = workerBuildDigest.toLowerCase();
  return cssCode.replace(
    /\/published\/[a-z0-9-]+\/([a-f0-9]{64})\/assets\/([a-z0-9-]{1,80})(?![a-z0-9-])/gi,
    (full, digest: string, assetId: string) =>
      digest.toLowerCase() === expected ? `/assets/${assetId}` : full
  );
}

export function rewriteWorkerPreviewAssetUrls(
  html: string,
  merchantSlug: string,
  workerBuildDigest: string,
  assetEntries: Readonly<Record<string, string>>
): string {
  const expectedSlug = merchantSlug.toLowerCase();
  const expectedDigest = workerBuildDigest.toLowerCase();
  return html.replace(
    /(?:\/published\/([a-z0-9-]+)\/([a-f0-9]{64}))?\/assets\/([a-z0-9-]{1,80})(?![a-z0-9-])/gi,
    (
      full,
      slug: string | undefined,
      digest: string | undefined,
      assetId: string
    ) => {
      if (
        (slug && slug.toLowerCase() !== expectedSlug) ||
        (digest && digest.toLowerCase() !== expectedDigest)
      ) {
        return full;
      }
      const target = assetEntries[assetId];
      return target ? new URL(target).href : full;
    }
  );
}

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
    bootstrap(
      ctx: ExperienceContext,
      manifest: ExperienceManifest,
      routeId: string
    ): Promise<PublicBootstrap>;
  }
) {
  const deadlineMs = options.renderTimeoutMs ?? 5000;
  let bootstrap: PublicBootstrap | undefined;
  const launch = await vault.consumePrerender(
    ctx.actorUserId,
    input.ref,
    async (resources) => {
      const fresh = await options.bootstrap(ctx, input.manifest, input.routeId);
      const merchantSlug =
        fresh.merchantSlug ??
        options.merchantSlug ??
        (await resolveOwnedMerchantSlug(ctx));
      const assetEntries = Object.fromEntries(
        resources
          .filter((r) => r.path.startsWith('assets/'))
          .map((r) => [r.path.slice(7), r.url])
      );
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
      const js = resources.find((r) => r.path === 'app.js');
      const css = resources.find((r) => r.path === 'app.css');
      if (!js) throw new Error('BUILD_FAILED');

      const previewToken = `prv_${randomBytes(24).toString('hex')}`;
      const harness = await startWorkerPreviewHarness({
        merchantId: ctx.merchantId,
        merchantSlug,
        ownerUserId: ctx.actorUserId,
        previewToken,
        release: input.release,
        dispatchTimeoutMs: deadlineMs,
        anonClient:
          options.anonClient ??
          createBootstrapEdgeCatalogClient(ctx.merchantId, bootstrap),
      });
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
        .replaceAll(input.release.assets.clientAssetPath, safeJsUrl);
      if (css) {
        rewritten = rewritten.replaceAll(
          input.release.assets.cssAssetPath,
          new URL(css.url).href
        );
      }
      rewritten = rewriteWorkerPreviewAssetUrls(
        rewritten,
        merchantSlug,
        input.release.buildDigest,
        assetEntries
      );
      await requireExperienceOwner(ctx);
      return rewritten;
    }
  );
  if (!bootstrap) throw new Error('BUILD_FAILED');
  return { ...launch, bootstrap, renderMode: 'worker' as const };
}

export function createWorkerPreviewSessionRegistry(deps: {
  workerArtifacts: WorkerReleaseArtifacts;
  anonClient: SupabaseClient;
}) {
  const keyOf = (merchantId: string, buildId: string) =>
    JSON.stringify([merchantId, buildId]);
  const sessions = new Map<
    string,
    {
      merchantId: string;
      merchantSlug: string;
      buildDigest: string;
      sourceDigest: string;
      harness: ActiveWorkerPreviewHarness;
      previewToken: string;
    }
  >();
  return {
    async issueSession(input: {
      merchantId: string;
      merchantSlug: string;
      ownerUserId: string;
      buildId: string;
      buildDigest: string;
      sourceDigest: string;
      declaredAssets?: ReadonlyMap<string, PreviewDeclaredAsset>;
    }) {
      const release = deps.workerArtifacts.read({
        merchantId: input.merchantId,
        buildId: input.buildId,
        buildDigest: input.buildDigest,
        sourceDigest: input.sourceDigest,
      });
      const key = keyOf(input.merchantId, input.buildId);
      const existing = sessions.get(key);
      if (existing) {
        if (
          existing.merchantId === input.merchantId &&
          existing.merchantSlug === input.merchantSlug &&
          existing.buildDigest === input.buildDigest &&
          existing.sourceDigest === input.sourceDigest
        ) {
          return existing;
        }
        sessions.delete(key);
        await existing.harness.close().catch(() => undefined);
      }
      const previewToken = `prv_${randomBytes(24).toString('hex')}`;
      const harness = await startWorkerPreviewHarness({
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        ownerUserId: input.ownerUserId,
        previewToken,
        release,
        anonClient: deps.anonClient,
        declaredAssets: input.declaredAssets,
      });
      const created = {
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        buildDigest: input.buildDigest,
        sourceDigest: input.sourceDigest,
        harness,
        previewToken,
      };
      sessions.set(key, created);
      return created;
    },
    getSession(merchantId: string, buildId: string) {
      const found = sessions.get(keyOf(merchantId, buildId));
      return found?.merchantId === merchantId ? found : undefined;
    },
    async closeAll() {
      const active = [...sessions.values()];
      sessions.clear();
      await Promise.all(active.map((entry) => entry.harness.close()));
    },
  };
}
