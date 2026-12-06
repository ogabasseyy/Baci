// @vitest-environment node
import type {
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import { sourceDigest } from '@baci/shared/experience';
import { describe, expect, it } from 'vitest';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import {
  boundWorkerCatalogProductPayload,
  boundWorkerCatalogSearchPayload,
} from './bound-worker-catalog-payload';
import { createLocalPrerenderPipeline } from './local-prerender-pipeline';
import { digestBytes } from './manifest-digest';
import { createPreviewVault } from './preview-service';
import { recoverEvictedWorkerPreviewRelease } from './recover-worker-preview-release';
import { createBootstrapEdgeCatalogClient } from './worker-preview-catalog-client';
import { seedBootstrapProductsMap } from './worker-preview-query-abort';
import { createWorkerReleaseArtifacts } from './worker-release-artifacts';

describe('bootstrap variant requirement preservation and correlatable catalogRevision retention', () => {
  it('preserves requiresVariant/has_variants on empty-variant bootstrap products and retains catalogRevision across Worker catalog egress', async () => {
    const hostRev = '9'.repeat(64);
    const bootstrap: PublicBootstrap = {
      merchantSlug: 'orbit-gadgets',
      currency: 'NGN',
      capabilities: ['catalog.read'],
      assets: {},
      route: {
        epoch: 1,
        routeId: 'home',
        canonicalPath: '/',
        params: {},
        publicDataRevision: hostRev,
      },
      catalog: {
        revision: hostRev,
        products: [
          {
            id: 'prod-var-oos',
            slug: 'orbit-fold',
            name: 'Orbit Fold (Variant Product)',
            price: 1_200_000,
            currency: 'NGN',
            image: null,
            available: false,
            requiresVariant: true,
            variants: [],
          },
        ],
      },
    };

    const seeded = seedBootstrapProductsMap(bootstrap, {});
    expect(seeded.get('prod-var-oos')).toMatchObject({
      id: 'prod-var-oos',
      requiresVariant: true,
      has_variants: true,
      variants: [],
    });

    const client = createBootstrapEdgeCatalogClient(
      '11111111-1111-4111-8111-111111111111',
      bootstrap
    );
    const searchRpc = await client.rpc('search_edge_storefront_catalog', {
      p_merchant_id: '11111111-1111-4111-8111-111111111111',
      p_limit: 12,
      p_page: 1,
    });
    const boundedSearch = boundWorkerCatalogSearchPayload(
      searchRpc.data
    ) as Record<string, unknown>;
    expect(boundedSearch.catalogRevision).toBe(hostRev);
    expect(
      (boundedSearch.products as Record<string, unknown>[])[0]
    ).toMatchObject({
      id: 'prod-var-oos',
      requiresVariant: true,
      has_variants: true,
    });

    const pdpRpc = await client.rpc('get_edge_storefront_product', {
      p_merchant_id: '11111111-1111-4111-8111-111111111111',
      p_product_slug: 'orbit-fold',
    });
    const boundedPdp = boundWorkerCatalogProductPayload(pdpRpc.data) as Record<
      string,
      unknown
    >;
    expect(boundedPdp.catalogRevision).toBe(hostRev);
    expect(boundedPdp.product).toMatchObject({
      id: 'prod-var-oos',
      requiresVariant: true,
      has_variants: true,
    });
  });

  it('prefers pipeline/owner-pinned merchantSlug over stale bootstrap merchantSlug and isolates per-merchant recovery concurrency', async () => {
    const manifest: ExperienceManifest = {
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'App.tsx',
      files: [
        {
          path: 'App.tsx',
          content:
            'export default function App({ merchantSlug }: { merchantSlug?: string }) { return <main>Slug:{merchantSlug}</main>; }',
        },
      ],
      packages: [],
      routes: [{ path: '/', view: 'home' }],
      assets: [],
      capabilities: ['catalog.read'],
    };
    const release = await compileExperienceWorkerRelease({
      manifest,
      merchantSlug: 'pinned-slug',
      previewOrigin: 'http://127.0.0.1:4101',
    });
    const workerArtifacts = createWorkerReleaseArtifacts();
    const buildDigest = digestBytes('export default 1\0');
    workerArtifacts.retain({
      merchantId: '11111111-1111-4111-8111-111111111111',
      buildId: '33333333-3333-4333-8333-333333333333',
      buildDigest,
      sourceDigest: sourceDigest(manifest),
      release,
    });
    const vault = createPreviewVault({
      now: Date.now,
      origin: 'http://127.0.0.1:4102',
      isActive: async () => true,
    });
    const pipeline = createLocalPrerenderPipeline({
      canonicalBase: 'http://127.0.0.1:4101',
      merchantSlug: 'pinned-slug',
      enableWorkerCompiler: true,
      vault,
      build: {
        hostOrigin: 'http://127.0.0.1:4101',
        key: new Uint8Array(32).fill(7),
        toolchainDigest: 'a'.repeat(64),
        recordVerifiedEvidence: async () => {},
        transient: {
          put: () => ({ id: 't1', digest: 'a'.repeat(64), bytes: 1 }),
          take: () => Buffer.from('x'),
        } as never,
        workerCompiler: {
          merchantSlug: 'pinned-slug',
          previewOrigin: 'http://127.0.0.1:4101',
          artifacts: workerArtifacts,
        },
      },
      bootstrap: async () => ({
        merchantSlug: 'stale-renamed-slug',
        currency: 'NGN',
        capabilities: ['catalog.read'],
        route: {
          epoch: 1,
          routeId: 'home',
          canonicalPath: '/',
          params: {},
          publicDataRevision: '1:1',
        },
        catalog: { revision: '1:1', products: [] },
      }),
    });
    const makeCtx = (merchantId: string, nonce: string) => ({
      actorUserId: 'owner-1',
      merchantId,
      requestOrigin: 'http://127.0.0.1:4101',
      supabase: {
        auth: {
          getUser: async () => ({
            data: { user: { id: 'owner-1' } },
            error: null,
          }),
        },
        rpc: async (fn: string) =>
          fn === 'experience_create_preview_binding'
            ? { data: 'bind-pinned', error: null }
            : { data: true, error: null },
        from: (table: string) => {
          const rows: Record<string, unknown> = {
            merchants: { slug: 'pinned-slug' },
            experience_builds: {
              build_digest: buildDigest,
              job_id: 'job-1',
              host_origin: 'http://127.0.0.1:4101',
            },
            experience_jobs: {
              artifact_id: 'art-1',
              attempt_nonce: nonce,
              status: 'finalized',
              source_digest: sourceDigest(manifest),
            },
            experience_artifacts: { manifest },
            experience_evidence: { worker_build_digest: release.buildDigest },
          };
          const q = {
            select: () => q,
            eq: () => q,
            maybeSingle: async () => ({ data: rows[table], error: null }),
          };
          return q;
        },
      } as never,
    });

    const launch = (await pipeline.owner.createPreviewLaunch(
      makeCtx('11111111-1111-4111-8111-111111111111', 'n1'),
      { buildId: '33333333-3333-4333-8333-333333333333', routeId: 'home' }
    )) as { src: string; bootstrap: PublicBootstrap };
    expect(launch.bootstrap.merchantSlug).toBe('pinned-slug');
    const ticket = new URL(launch.src).pathname.split('/')[2] ?? '';
    const html = Buffer.from(
      (await vault.read(ticket, 'index.html')).bytes
    ).toString('utf8');
    expect(html.replaceAll('<!-- -->', '')).toContain('Slug:pinned-slug');

    // Two concurrent recoveries on Merchant A do not block Merchant B
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const slowPrerender = {
      artifacts: {} as never,
      workerArtifacts: createWorkerReleaseArtifacts(),
      merchantSlug: 'pinned-slug',
      bootstrap: async () => launch.bootstrap,
      execute: (async () => {
        await gate;
        return { jobId: 'j', wallMs: 1, output: release };
      }) as never,
    };
    const pA1 = recoverEvictedWorkerPreviewRelease(
      makeCtx('11111111-1111-4111-8111-111111111111', 'n1'),
      {
        buildId: 'b1',
        buildDigest,
        jobId: 'job-1',
        hostOrigin: 'http://127.0.0.1:4101',
        manifest,
      },
      slowPrerender
    );
    const pA2 = recoverEvictedWorkerPreviewRelease(
      makeCtx('11111111-1111-4111-8111-111111111111', 'n2'),
      {
        buildId: 'b2',
        buildDigest,
        jobId: 'job-1',
        hostOrigin: 'http://127.0.0.1:4101',
        manifest,
      },
      slowPrerender
    );
    await expect(
      recoverEvictedWorkerPreviewRelease(
        makeCtx('11111111-1111-4111-8111-111111111111', 'n3'),
        {
          buildId: 'b3',
          buildDigest,
          jobId: 'job-1',
          hostOrigin: 'http://127.0.0.1:4101',
          manifest,
        },
        slowPrerender
      )
    ).rejects.toThrow('QUOTA_EXCEEDED');
    const pB1 = recoverEvictedWorkerPreviewRelease(
      makeCtx('22222222-2222-4222-8222-222222222222', 'n1'),
      {
        buildId: 'b4',
        buildDigest,
        jobId: 'job-1',
        hostOrigin: 'http://127.0.0.1:4101',
        manifest,
      },
      slowPrerender
    );
    await new Promise((r) => setTimeout(r, 10));
    releaseGate();
    const [rA1, rA2, rB1] = await Promise.all([pA1, pA2, pB1]);
    expect(rA1?.buildDigest).toBe(release.buildDigest);
    expect(rA2?.buildDigest).toBe(release.buildDigest);
    expect(rB1?.buildDigest).toBe(release.buildDigest);
  });
});
