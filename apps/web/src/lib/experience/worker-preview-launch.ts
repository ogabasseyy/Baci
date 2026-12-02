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
import type { WorkerReleaseArtifacts } from './worker-release-artifacts';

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
  return cssCode.replace(
    new RegExp(
      `/published/[a-z0-9-]+/${workerBuildDigest}/assets/([a-z0-9-]{1,80})`,
      'gi'
    ),
    '/assets/$1'
  );
}

export function createBootstrapEdgeCatalogClient(
  merchantId: string,
  bootstrap: PublicBootstrap
): SupabaseClient {
  const mapProduct = (p: PublicBootstrap['catalog']['products'][number]) => ({
    id: p.id,
    slug: p.slug,
    name: p.name,
    price: p.price,
    priceNgn: p.price,
    currency: p.currency ?? bootstrap.currency ?? 'NGN',
    image: typeof p.image === 'object' && p.image ? p.image.assetId : null,
    inStock: p.variants.length === 0 || p.variants.some((v) => v.available),
    available: p.variants.length === 0 || p.variants.some((v) => v.available),
    variants: p.variants.map((v) => ({
      id: v.id,
      label: v.label,
      price: v.price ?? p.price,
      available: v.available,
      inStock: v.available,
    })),
  });
  const evaluate = (fn: string, params: Record<string, unknown>) => {
    if (params.p_merchant_id !== merchantId) {
      return { data: null, error: { message: 'TENANT_MISMATCH' } };
    }
    const items = bootstrap.catalog.products.map(mapProduct);
    if (fn === 'search_edge_storefront_catalog') {
      const q = String(params.p_query ?? '')
        .trim()
        .toLowerCase();
      const filtered = q
        ? items.filter(
            (item) =>
              item.name.toLowerCase().includes(q) ||
              item.slug.toLowerCase().includes(q)
          )
        : items;
      return {
        data: {
          merchantId,
          generation: 1,
          availabilityGeneration: 1,
          categoryExists: true,
          products: filtered,
          facets: { brands: [], conditions: [], totalMatches: filtered.length },
        },
        error: null,
      };
    }
    if (fn === 'get_edge_storefront_product') {
      const slugArg =
        typeof params.p_product_slug === 'string'
          ? params.p_product_slug
          : null;
      const idArg =
        typeof params.p_product_id === 'string' ? params.p_product_id : null;
      const found =
        items.find(
          (item) =>
            (slugArg && item.slug === slugArg) || (idArg && item.id === idArg)
        ) ?? null;
      return {
        data: {
          merchantId,
          generation: 1,
          availabilityGeneration: 1,
          product: found,
        },
        error: null,
      };
    }
    return { data: null, error: { message: `Unsupported RPC: ${fn}` } };
  };
  return {
    rpc: (fn: string, params: Record<string, unknown>) =>
      Promise.resolve(evaluate(fn, params)),
  } as unknown as SupabaseClient;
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
    bootstrap(
      ctx: ExperienceContext,
      manifest: ExperienceManifest,
      routeId: string
    ): Promise<PublicBootstrap>;
  }
) {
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
        anonClient:
          options.anonClient ??
          createBootstrapEdgeCatalogClient(ctx.merchantId, bootstrap),
      });
      let workerHtml: string;
      try {
        const canonicalPath = bootstrap.route.canonicalPath.startsWith('/')
          ? bootstrap.route.canonicalPath
          : '/';
        const res = await harness.fetch(
          new Request(`https://${merchantSlug}.mybaci.store${canonicalPath}`, {
            headers: {
              authorization: `Bearer ${previewToken}`,
              ...(ctx.actorUserId
                ? { 'x-baci-preview-actor': ctx.actorUserId }
                : {}),
            },
          })
        );
        if (res.status >= 500) throw new Error('BUILD_FAILED');
        workerHtml = await res.text();
      } finally {
        await harness.close();
      }
      if (!workerHtml.includes('id="root"')) throw new Error('BUILD_FAILED');

      let rewritten = workerHtml
        .replace(
          /<meta\s+name="robots"\s+content="index,\s*follow"\s*\/?>/i,
          '<meta name="robots" content="noindex, nofollow" />'
        )
        .replaceAll(
          `<script src="${input.release.assets.clientAssetPath}"></script>`,
          `<script defer src="${js.url}"></script>`
        )
        .replaceAll(input.release.assets.clientAssetPath, js.url);
      if (css) {
        rewritten = rewritten.replaceAll(
          input.release.assets.cssAssetPath,
          css.url
        );
      }
      for (const [assetId, assetUrl] of Object.entries(assetEntries)) {
        rewritten = rewritten
          .replaceAll(
            `/published/${merchantSlug}/${input.release.buildDigest}/assets/${assetId}`,
            assetUrl
          )
          .replaceAll(`/assets/${assetId}`, assetUrl);
      }
      await requireExperienceOwner(ctx);
      return rewritten;
    }
  );
  if (!bootstrap) throw new Error('BUILD_FAILED');
  return { ...launch, bootstrap, renderMode: 'worker' as const };
}

/** Manages live multi-route Worker preview sessions backed by WorkerReleaseArtifacts. */
export function createWorkerPreviewSessionRegistry(deps: {
  workerArtifacts: WorkerReleaseArtifacts;
  anonClient: SupabaseClient;
}) {
  const sessions = new Map<
    string,
    { harness: ActiveWorkerPreviewHarness; previewToken: string }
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
      const existing = sessions.get(input.buildId);
      if (existing) {
        return existing;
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
      const created = { harness, previewToken };
      sessions.set(input.buildId, created);
      return created;
    },
    getSession(buildId: string) {
      return sessions.get(buildId);
    },
    async closeAll() {
      const active = [...sessions.values()];
      sessions.clear();
      await Promise.all(active.map((entry) => entry.harness.close()));
    },
  };
}
