// @vitest-environment node
import { randomUUID } from 'node:crypto';
import type { PublicBootstrap } from '@baci/shared/experience';
import { sourceDigest } from '@baci/shared/experience';
import { describe, expect, it, vi } from 'vitest';
import { parseExperienceManifest } from '@/schemas/experience-manifest';
import { createTransientOutputStore } from '../../../tools/experience-runner/transient-output-store';
import { createLocalPrerenderPipeline } from './local-prerender-pipeline';
import { digestBytes } from './manifest-digest';
import { createPreviewVault } from './preview-service';
import { buildValidSyntheticWorkerRelease } from './verify-worker-release.test-support';
import { createBootstrapEdgeCatalogClient } from './worker-preview-catalog-client';
import { rewriteWorkerPreviewAssetUrls } from './worker-preview-launch';

describe('worker-preview-catalog-client and asset/origin helpers', () => {
  it('preserves explicit sold-out product availability and supports SKU + category-qualified lookups', async () => {
    const merchantId = '11111111-1111-4111-8111-111111111111';
    const bootstrap = {
      currency: 'NGN',
      capabilities: ['catalog.read'],
      route: {
        epoch: 1,
        routeId: 'product',
        canonicalPath: '/collections/phones/products/orbit-sold-out',
        params: { category: 'phones', productSlug: 'orbit-sold-out' },
        publicDataRevision: '1:1',
      },
      catalog: {
        revision: '1:1',
        products: [
          {
            id: 'prod-sold-out',
            slug: 'orbit-sold-out',
            sku: 'SKU-ORBIT-001',
            brand: 'Orbit',
            condition: 'new',
            canonicalPath: '/phones/orbit-sold-out',
            name: 'Orbit Sold Out Edition',
            price: 750000,
            currency: 'NGN',
            available: false,
            image: { assetId: 'hero-orbit', alt: 'Orbit Hero Image' },
            variants: [],
          },
          ...Array.from({ length: 54 }, (_, idx) => ({
            id: `prod-extra-${idx}`,
            slug: `orbit-extra-${idx}`,
            canonicalPath: `/phones/orbit-extra-${idx}`,
            name: `Orbit Extra ${idx}`,
            price: 100000,
            currency: 'NGN',
            available: true,
            image: null,
            variants: [],
          })),
        ],
      },
    } as unknown as PublicBootstrap;

    const client = createBootstrapEdgeCatalogClient(merchantId, bootstrap);
    const bySku = await client.rpc('get_edge_storefront_product', {
      p_merchant_id: merchantId,
      p_sku: 'SKU-ORBIT-001',
      p_category_slug: 'phones',
    });
    expect(bySku.error).toBeNull();
    expect(bySku.data).toMatchObject({
      product: {
        id: 'prod-sold-out',
        sku: 'SKU-ORBIT-001',
        brand: 'Orbit',
        categorySlug: 'phones',
        available: false,
        inStock: false,
        image: { assetId: 'hero-orbit', alt: 'Orbit Hero Image' },
      },
    });

    const page1 = await client.rpc('search_edge_storefront_catalog', {
      p_merchant_id: merchantId,
      p_limit: 12,
      p_page: 1,
    });
    const page1Data = page1.data as {
      products: { image: unknown }[];
      facets: { totalMatches: number };
    };
    expect(page1Data.products).toHaveLength(12);
    expect(page1Data.products[0]?.image).toEqual({
      assetId: 'hero-orbit',
      alt: 'Orbit Hero Image',
    });
    expect(page1Data.facets.totalMatches).toBe(55);

    const page5 = await client.rpc('search_edge_storefront_catalog', {
      p_merchant_id: merchantId,
      p_limit: 12,
      p_page: 5,
    });
    expect((page5.data as { products: unknown[] }).products).toHaveLength(7);

    const wrongCategory = await client.rpc('get_edge_storefront_product', {
      p_merchant_id: merchantId,
      p_product_slug: 'orbit-sold-out',
      p_category_slug: 'laptops',
    });
    expect(wrongCategory.data).toMatchObject({ product: null });
  });

  it('rewrites complete asset URLs in a single pass without corrupting shared prefixes', () => {
    const digest = 'a'.repeat(64);
    const html = [
      '<img src="/assets/logo" alt="a" />',
      '<img src="/assets/logo-dark" alt="b" />',
      `<img src="/published/orbit-gadgets/${digest}/assets/logo-dark" alt="c" />`,
    ].join('');
    const out = rewriteWorkerPreviewAssetUrls(html, 'orbit-gadgets', digest, {
      logo: 'https://output.baci-runtime.test/resource/t1/assets/logo',
      'logo-dark':
        'https://output.baci-runtime.test/resource/t2/assets/logo-dark',
    });
    expect(out).toBe(
      [
        '<img src="https://output.baci-runtime.test/resource/t1/assets/logo" alt="a" />',
        '<img src="https://output.baci-runtime.test/resource/t2/assets/logo-dark" alt="b" />',
        '<img src="https://output.baci-runtime.test/resource/t2/assets/logo-dark" alt="c" />',
      ].join('')
    );
  });

  it('forwards local hostOrigin as Worker previewOrigin in createLocalPrerenderPipeline without breaking local runExperienceBuild', async () => {
    const hostOrigin = 'http://127.0.0.1:4100';
    const js = 'export default ()=>null';
    const css = '';
    const candidate = {
      javascript: js,
      css,
      imports: [],
      hostOrigin,
      digest: digestBytes(`${js}\0${css}`),
    };
    const workerRelease = buildValidSyntheticWorkerRelease('local-pipeline');
    const seenWorkerPayloads: Record<string, unknown>[] = [];
    const execute = vi.fn(async (kind: string, payload: unknown) => {
      if (kind === 'storefront-worker-build') {
        seenWorkerPayloads.push(payload as Record<string, unknown>);
        return { jobId: randomUUID(), wallMs: 1, output: workerRelease };
      }
      if (kind === 'prerender-build') {
        return {
          jobId: randomUUID(),
          wallMs: 1,
          output: { client: candidate, renderer: candidate },
        };
      }
      if (kind === 'prerender') {
        return {
          jobId: randomUUID(),
          wallMs: 1,
          output: { format: 'baci-prerender/v1', html: '<main>Local</main>' },
        };
      }
      return {
        jobId: randomUUID(),
        wallMs: 1,
        output: {
          status: 'passed',
          buildDigest: candidate.digest,
          screenshot: Buffer.from('89504e470d0a1a0a', 'hex').toString('base64'),
        },
      };
    });
    const manifest = parseExperienceManifest({
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'app.tsx',
      files: [{ path: 'app.tsx', content: js }],
      packages: [],
      routes: [{ path: '/', view: 'home' }],
      assets: [],
      capabilities: [],
    });
    const jobId = randomUUID();
    const baseSettings = {
      canonicalBase: `${hostOrigin}/orbit-gadgets`,
      merchantSlug: 'orbit-gadgets',
      vault: createPreviewVault({
        now: Date.now,
        isActive: async () => true,
        origin: hostOrigin,
      }),
      build: {
        hostOrigin,
        key: new Uint8Array(32).fill(3),
        toolchainDigest: 'b'.repeat(64),
        transient: createTransientOutputStore(),
        execute: execute as never,
        recordVerifiedEvidence: async () => undefined,
      },
      bootstrap: async () => ({
        route: {
          epoch: 1,
          routeId: 'home',
          canonicalPath: '/',
          params: {},
          publicDataRevision: '1',
        },
        catalog: { revision: '1', products: [] },
        capabilities: [],
      }),
    };
    const pipeline = createLocalPrerenderPipeline({
      ...baseSettings,
      enableWorkerCompiler: true,
    });

    let status = 'queued';
    const ctx = {
      merchantId: 'merchant-local',
      actorUserId: 'owner-local',
      supabase: {
        auth: {
          getUser: async () => ({
            data: { user: { id: 'owner-local' } },
            error: null,
          }),
        },
        rpc: vi.fn(async (name: string) => {
          if (name === 'experience_claim_build') {
            status = 'running';
            return {
              data: {
                id: jobId,
                artifact_id: 'art-1',
                source_digest: sourceDigest(manifest),
                attempt_nonce: 'nonce-1',
                status,
                expires_at: '2099-01-01T00:00:00.000Z',
              },
              error: null,
            };
          }
          if (name === 'experience_finalize_build') {
            status = 'finalized';
            return { data: 'build-local', error: null };
          }
          return { data: true, error: null };
        }),
        from: (table: string) => {
          const q = {
            select: () => q,
            eq: () => q,
            maybeSingle: async () => ({
              error: null,
              data:
                table === 'experience_jobs'
                  ? {
                      id: jobId,
                      artifact_id: 'art-1',
                      source_digest: sourceDigest(manifest),
                      attempt_nonce: 'nonce-1',
                      status,
                      expires_at: '2099-01-01T00:00:00.000Z',
                    }
                  : { manifest },
            }),
          };
          return q;
        },
      } as never,
    };

    const res = await pipeline.finalizeBuild(ctx, {
      jobId,
      idempotencyKey: randomUUID(),
    });
    expect(res.buildId).toBe('build-local');
    expect(seenWorkerPayloads).toHaveLength(2);
    expect(seenWorkerPayloads[0]).toMatchObject({
      merchantSlug: 'orbit-gadgets',
      previewOrigin: hostOrigin,
    });

    const badPipeline = createLocalPrerenderPipeline({
      ...baseSettings,
      build: {
        ...baseSettings.build,
        workerCompiler: {
          merchantSlug: 'orbit-gadgets',
          mode: 'full-code',
          hostOrigin: 'https://evil.example.com',
          artifacts: { read: vi.fn(), retain: vi.fn() },
        },
      },
    });
    await expect(
      badPipeline.finalizeBuild(ctx, { jobId, idempotencyKey: randomUUID() })
    ).rejects.toThrow('INVALID_WORKER_ORIGIN');
  });
});
