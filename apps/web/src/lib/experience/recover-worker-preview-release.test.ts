// @vitest-environment node
import { createHash } from 'node:crypto';
import type {
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import { sourceDigest } from '@baci/shared/experience';
import { describe, expect, it, vi } from 'vitest';
import { parseExperienceManifest } from '@/schemas/experience-manifest';
import { createLocalPrerenderArtifacts } from '../../../tools/experience-runner/prerender-artifacts';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { createPreviewLaunch } from './preview-launch';
import { createPreviewVault } from './preview-service';
import { serializeBoundedPreviewDocument } from './worker-preview-descriptions';
import { MAX_PREVIEW_DOCUMENT_BYTES } from './worker-preview-document-budget';
import { createWorkerReleaseArtifacts } from './worker-release-artifacts';

vi.mock('./authorization', () => ({
  ownerRpcArgs: () => ({}),
  requireExperienceOwner: async (ctx: unknown) => ctx,
}));

describe('manifest route invariants, document baseline budget, and evicted Worker preview recovery', () => {
  it('enforces structural route invariants at parseExperienceManifest and compiles static/custom-param full-code routes cleanly', async () => {
    const base = {
      format: 'baci.experience/v2' as const,
      runtime: 'react-browser-sandbox/v1' as const,
      sdkVersion: 'commerce-bridge/v1' as const,
      entry: 'App.tsx',
      files: [
        {
          path: 'App.tsx',
          content: 'export default function App() { return <main>OK</main>; }',
        },
      ],
      packages: [],
      assets: [],
      capabilities: ['catalog.read' as const],
    };

    for (const invalidRoutes of [
      [{ path: '/pages/foo/', view: 'editorial' }],
      [{ path: '//pages/foo', view: 'editorial' }],
      [{ path: '/_baci/internal', view: 'editorial' }],
      [
        { path: '/products/[handle]', view: 'product' },
        { path: '/products/[slug]', view: 'product' },
      ],
    ]) {
      expect(() =>
        parseExperienceManifest({ ...base, routes: invalidRoutes })
      ).toThrow();
    }

    const staticAndCustom: ExperienceManifest = parseExperienceManifest({
      ...base,
      routes: [
        { path: '/', view: 'home' },
        { path: '/products', view: 'product' },
        { path: '/collections/all', view: 'collection' },
        { path: '/items/[customItem]', view: 'product' },
      ],
    });
    const compiled = await compileExperienceWorkerRelease({
      manifest: staticAndCustom,
      merchantSlug: 'orbit-gadgets',
    });
    expect(compiled.buildDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it('keeps the zero-product fallback within MAX_PREVIEW_DOCUMENT_BYTES and rejects oversized markup shells', () => {
    const nearCapPrefix = `<div id="root">${'m'.repeat(3_850_000)}</div><script id="__BACI_STOREFRONT_STATE__" type="application/json">`;
    const hugeCategories = Array.from({ length: 1500 }, (_, i) => ({
      id: `cat-${i}`,
      slug: `category-slug-long-${i}`,
      name: `Category Label ${i} Flagship Collection`,
    }));
    const bounded = serializeBoundedPreviewDocument(
      nearCapPrefix,
      '</script>',
      {
        products: [{ id: 'p1', description: 'd'.repeat(20_000) }],
        productDetail: null,
        previewAssets: { hero: 'https://preview.baci.test/resource/hero' },
        previewCatalog: {
          revision: '1:1',
          categories: hugeCategories,
          products: [{ id: 'p1', name: 'Orbit' }],
          facets: { brands: [], conditions: [], totalMatches: 42 },
        },
      },
      JSON.stringify
    );
    expect(Buffer.byteLength(bounded, 'utf8')).toBeLessThanOrEqual(
      MAX_PREVIEW_DOCUMENT_BYTES
    );
    expect(() =>
      serializeBoundedPreviewDocument(
        `<main>${'x'.repeat(MAX_PREVIEW_DOCUMENT_BYTES + 100)}</main>`,
        '</script>',
        { previewCatalog: { revision: '1:1', products: [] } },
        JSON.stringify
      )
    ).toThrow('BUILD_FAILED');
  });

  it('recovers an evicted Worker release when worker_build_digest is recorded, rejects drifted digests, and preserves null legacy-only fallback', async () => {
    const manifest: ExperienceManifest = {
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'App.tsx',
      files: [
        {
          path: 'App.tsx',
          content:
            'export default function App() { return <main>Recovered Worker SSR</main>; }',
        },
      ],
      packages: [],
      routes: [{ path: '/', view: 'home' }],
      assets: [],
      capabilities: ['catalog.read'],
    };
    const precompiled = await compileExperienceWorkerRelease({
      manifest,
      merchantSlug: 'orbit-gadgets',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
      previewOrigin: 'https://orbit-gadgets.mybaci.store',
    });
    const buildDigest = 'b'.repeat(64);
    const bootstrapFn = async (): Promise<PublicBootstrap> => ({
      merchantSlug: 'orbit-gadgets',
      currency: 'NGN',
      capabilities: ['catalog.read'],
      assets: {},
      route: {
        epoch: 1,
        routeId: 'home',
        canonicalPath: '/',
        params: {},
        publicDataRevision: '1:1',
      },
      catalog: { revision: '1:1', products: [] },
    });

    let bindingSeq = 0;
    const hexSha = (s: string) => createHash('sha256').update(s).digest('hex');
    const jsHex = Buffer.from('export default 1').toString('hex');
    const cssHex = Buffer.from('*{}').toString('hex');
    const makeCtx = (recordedWorkerDigest: string | null) => ({
      actorUserId: 'owner-1',
      merchantId: '11111111-1111-4111-8111-111111111111',
      supabase: {
        rpc: async (fn: string) =>
          fn === 'experience_create_preview_binding'
            ? { data: `binding-rec-${++bindingSeq}`, error: null }
            : { data: null, error: { message: 'UNSUPPORTED_RPC' } },
        from: (table: string) => {
          const rows: Record<string, unknown> = {
            experience_builds: {
              build_digest: buildDigest,
              job_id: 'job-1',
              host_origin: 'https://orbit-gadgets.mybaci.store',
            },
            experience_jobs: {
              artifact_id: 'art-1',
              attempt_nonce: 'nonce-1',
              status: 'finalized',
              source_digest: sourceDigest(manifest),
            },
            experience_artifacts: { manifest },
            experience_evidence: { worker_build_digest: recordedWorkerDigest },
            merchants: { slug: 'orbit-gadgets' },
          };
          const q = {
            select: () => q,
            eq: () => q,
            in: () => q,
            order: () => q,
            range: async () => ({ data: [], error: null }),
            maybeSingle: async () => ({
              data: rows[table] ?? null,
              error: null,
            }),
            limit: async () => ({
              data:
                table === 'experience_build_files'
                  ? [
                      {
                        path: 'app.js',
                        mime: 'text/javascript',
                        bytes: `\\x${jsHex}`,
                        digest: hexSha('export default 1'),
                      },
                      {
                        path: 'app.css',
                        mime: 'text/css',
                        bytes: `\\x${cssHex}`,
                        digest: hexSha('*{}'),
                      },
                    ]
                  : [],
              error: null,
            }),
          };
          return q;
        },
      },
    });

    const vault = createPreviewVault({
      origin: 'https://preview.usebaci.com',
      now: Date.now,
      isActive: async () => true,
    });
    const emptyWorkerArtifacts = createWorkerReleaseArtifacts();
    const prerenderArtifacts = createLocalPrerenderArtifacts();
    const fastWorkerExecute = async () => ({
      jobId: 'worker-rec-job',
      wallMs: 2,
      output: precompiled,
    });
    const baseOpts = {
      artifacts: prerenderArtifacts,
      executionOrigin: 'https://preview.usebaci.com',
      merchantSlug: 'orbit-gadgets',
      bootstrap: bootstrapFn,
    };
    const host = 'https://orbit-gadgets.mybaci.store';
    const recoveredLaunch = await createPreviewLaunch(
      makeCtx(precompiled.buildDigest) as never,
      { buildId: 'build-evicted-1', routeId: '/' },
      vault,
      host,
      {
        ...baseOpts,
        workerArtifacts: emptyWorkerArtifacts,
        execute: fastWorkerExecute as never,
      }
    );
    expect('renderMode' in recoveredLaunch && recoveredLaunch.renderMode).toBe(
      'worker'
    );
    const ticket = new URL(recoveredLaunch.src).pathname.split('/')[2] ?? '';
    const htmlBuf = (await vault.read(ticket, 'index.html')).bytes;
    expect(Buffer.from(htmlBuf).toString('utf8')).toContain(
      'Recovered Worker SSR'
    );
    await expect(
      createPreviewLaunch(
        makeCtx('f'.repeat(64)) as never,
        { buildId: 'build-drifted-1', routeId: '/' },
        vault,
        host,
        {
          ...baseOpts,
          workerArtifacts: createWorkerReleaseArtifacts(),
          execute: fastWorkerExecute as never,
        }
      )
    ).rejects.toThrow('BUILD_FAILED');

    const legacyJs = 'export default () => "<main>Legacy Prerender</main>"';
    prerenderArtifacts.retain({
      merchantId: '11111111-1111-4111-8111-111111111111',
      buildId: 'build-legacy-1',
      buildDigest,
      sourceDigest: sourceDigest(manifest),
      renderer: {
        javascript: legacyJs,
        css: '',
        imports: [],
        digest: hexSha(`${legacyJs}\0`),
        hostOrigin: 'https://orbit-gadgets.mybaci.store',
      },
    });
    const legacyLaunch = await createPreviewLaunch(
      makeCtx(null) as never,
      { buildId: 'build-legacy-1', routeId: '/' },
      vault,
      'https://orbit-gadgets.mybaci.store',
      {
        ...baseOpts,
        workerArtifacts: createWorkerReleaseArtifacts(),
        execute: (async () => ({
          jobId: 'legacy-j',
          wallMs: 1,
          output: {
            format: 'baci-prerender/v1',
            html: '<main>Legacy Prerender</main>',
          },
        })) as never,
      }
    );
    expect('renderMode' in legacyLaunch && legacyLaunch.renderMode).toBe(
      'prerender'
    );
  });
});
