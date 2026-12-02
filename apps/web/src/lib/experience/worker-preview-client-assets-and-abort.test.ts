// @vitest-environment node
import { type PublicBootstrap, sourceDigest } from '@baci/shared/experience';
import { describe, expect, it, vi } from 'vitest';

const requireOwner = vi.hoisted(() => vi.fn(async (ctx: unknown) => ctx));
vi.mock('./authorization', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./authorization')>();
  return { ...actual, requireExperienceOwner: requireOwner };
});

import { parseExperienceManifest } from '@/schemas/experience-manifest';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { digestBytes } from './manifest-digest';
import { createPreviewLaunch } from './preview-launch';
import { createPreviewVault } from './preview-service';
import { snapshotWorkerPreviewCatalog } from './worker-preview-state';
import { createWorkerReleaseArtifacts } from './worker-release-artifacts';

describe('worker preview client asset rewriting and snapshot abort propagation', () => {
  it('aborts stalled RPC and enrichment queries when snapshotWorkerPreviewCatalog hits its deadline', async () => {
    const signals: AbortSignal[] = [];
    const neverResolvesWithAbort = (signal: AbortSignal) =>
      new Promise<{ data: unknown; error: unknown }>((_, reject) => {
        signals.push(signal);
        signal.addEventListener(
          'abort',
          () => reject(new Error('AbortedByDeadline')),
          { once: true }
        );
      });

    const bootstrap: PublicBootstrap = {
      route: {
        epoch: 1,
        routeId: 'home',
        canonicalPath: '/',
        params: {},
        publicDataRevision: 'rev-1',
      },
      catalog: {
        revision: 'rev-1',
        products: [
          {
            id: 'prod-1',
            slug: 'orbit-phone',
            name: 'Orbit Phone',
            price: 100000,
            currency: 'NGN',
            image: null,
            available: true,
            variants: [],
          },
        ],
      },
      capabilities: ['catalog.read'],
    };

    const anonClient = {
      rpc: () => ({
        abortSignal: (s: AbortSignal) => neverResolvesWithAbort(s),
      }),
    };

    const result = await snapshotWorkerPreviewCatalog(
      { merchantId: '11111111-1111-4111-8111-111111111111' },
      bootstrap,
      {},
      anonClient as never,
      { deadlineMs: 40 }
    );

    expect(result.incomplete).toBe(true);
    expect(result.products).toHaveLength(1);
    expect(signals.length).toBeGreaterThanOrEqual(1);
    expect(signals.every((s) => s.aborted)).toBe(true);
  });

  it('rewrites declared and reserved-remapped /assets/<id> literals in both SSR HTML and client app.js', async () => {
    const merchantId = '11111111-1111-4111-8111-111111111111';
    const buildId = '22222222-2222-4222-8222-222222222222';
    const jobId = '33333333-3333-4333-8333-333333333333';
    const artifactId = '44444444-4444-4444-8444-444444444444';
    const buildDigest = 'e'.repeat(64);
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64'
    );
    const pngDigest = digestBytes(pngBytes);

    const manifest = parseExperienceManifest({
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'app.tsx',
      files: [
        {
          path: 'app.tsx',
          content: `export default function App() {
            return (
              <main>
                <img alt="Hero" src="/assets/hero" />
                <img alt="HeroLarge" src="/assets/hero-large" />
                <img alt="Reserved" src="/assets/catalog-product-featured" />
              </main>
            );
          }`,
        },
      ],
      packages: [{ name: 'react', versionRef: 'platform-pinned' }],
      routes: [{ path: '/', view: 'home' }],
      assets: [
        { assetId: 'hero', alt: 'Hero' },
        { assetId: 'hero-large', alt: 'HeroLarge' },
        { assetId: 'catalog-product-featured', alt: 'Reserved' },
      ],
      capabilities: ['catalog.read'],
    });

    const release = await compileExperienceWorkerRelease({
      manifest,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });
    const workerArtifacts = createWorkerReleaseArtifacts();
    workerArtifacts.retain({
      merchantId,
      buildId,
      buildDigest,
      sourceDigest: sourceDigest(manifest),
      release,
    });

    const vault = createPreviewVault({
      now: Date.now,
      isActive: async () => true,
      origin: 'http://127.0.0.1:4101',
    });

    const ctx = {
      actorUserId: 'owner-1',
      merchantId,
      supabase: {
        rpc: vi.fn(async (fn: string) => {
          if (fn === 'experience_create_preview_binding') {
            return { data: 'binding-assets-1', error: null };
          }
          return { data: null, error: null };
        }),
        from: (table: string) => {
          const q = {
            select: () => q,
            eq: () => q,
            in: () => q,
            limit: () =>
              Promise.resolve({
                data:
                  table === 'experience_assets'
                    ? [
                        {
                          asset_id: 'hero',
                          mime: 'image/png',
                          digest: pngDigest,
                          purpose: 'design',
                          bytes: `\\x${pngBytes.toString('hex')}`,
                        },
                        {
                          asset_id: 'hero-large',
                          mime: 'image/png',
                          digest: pngDigest,
                          purpose: 'design',
                          bytes: `\\x${pngBytes.toString('hex')}`,
                        },
                        {
                          asset_id: 'catalog-product-featured',
                          mime: 'image/png',
                          digest: pngDigest,
                          purpose: 'design',
                          bytes: `\\x${pngBytes.toString('hex')}`,
                        },
                      ]
                    : [],
                error: null,
              }),
            maybeSingle: async () => ({
              error: null,
              data:
                table === 'experience_builds'
                  ? {
                      build_digest: buildDigest,
                      job_id: jobId,
                      host_origin: 'https://orbit-gadgets.mybaci.store',
                    }
                  : table === 'experience_jobs'
                    ? { artifact_id: artifactId }
                    : { manifest },
            }),
          };
          return q;
        },
      } as never,
    };

    const launch = await createPreviewLaunch(
      ctx as never,
      { buildId, routeId: 'home' },
      vault,
      'https://orbit-gadgets.mybaci.store',
      {
        artifacts: {
          read: () => {
            throw new Error('OUTPUT_NOT_RETAINED');
          },
        } as never,
        workerArtifacts,
        merchantSlug: 'orbit-gadgets',
        bootstrap: async () => ({
          route: {
            epoch: 1,
            routeId: 'home',
            canonicalPath: '/',
            params: {},
            publicDataRevision: 'rev-1',
          },
          catalog: { revision: 'rev-1', products: [] },
          capabilities: ['catalog.read'],
        }),
      }
    );

    const heroRes = launch.resources.find((r) => r.path === 'assets/hero');
    const heroLargeRes = launch.resources.find(
      (r) => r.path === 'assets/hero-large'
    );
    const reservedRes = launch.resources.find(
      (r) => r.path === 'assets/catalog-product-featured'
    );
    const jsRes = launch.resources.find((r) => r.path === 'app.js');
    expect(heroRes && heroLargeRes && reservedRes && jsRes).toBeTruthy();
    if (!heroRes || !heroLargeRes || !reservedRes || !jsRes)
      throw new Error('Missing resources');

    const jsPayload = await vault.read(jsRes.ticket, 'app.js');
    const jsText = Buffer.from(jsPayload.bytes).toString('utf8');
    expect(jsText).toContain(heroRes.url);
    expect(jsText).toContain(heroLargeRes.url);
    expect(jsText).toContain(reservedRes.url);
    expect(jsText).not.toContain('"/assets/hero"');
    expect(jsText).not.toContain('"/assets/hero-large"');
    expect(jsText).not.toContain('"/assets/catalog-product-featured"');
    expect(jsRes.digest).toBe(digestBytes(jsText));

    const htmlTicket = new URL(launch.src).pathname.split('/')[2] ?? '';
    const htmlPayload = await vault.read(htmlTicket, 'index.html');
    const htmlText = Buffer.from(htmlPayload.bytes).toString('utf8');
    expect(htmlText).toContain(`src="${heroRes.url}"`);
    expect(htmlText).toContain(`src="${heroLargeRes.url}"`);
    expect(htmlText).toContain(`src="${reservedRes.url}"`);

    const rawJs = Buffer.from(
      'const a="/assets/hero",b=\'/assets/missing\',c=`/assets/hero.png`,re=/\\/assets\\/hero/;',
      'utf8'
    );
    const directRef = vault.create({
      ownerId: 'owner-1',
      merchantId,
      bindingId: 'binding-direct-js',
      buildDigest,
      files: [
        {
          path: 'app.js',
          mime: 'text/javascript',
          bytes: rawJs,
          digest: digestBytes(rawJs),
        },
        {
          path: 'assets/hero',
          mime: 'image/png',
          bytes: pngBytes,
          digest: pngDigest,
        },
      ],
    });
    const directLaunch = vault.consume('owner-1', directRef);
    const directHero = directLaunch.resources.find(
      (r) => r.path === 'assets/hero'
    );
    const directJs = directLaunch.resources.find((r) => r.path === 'app.js');
    if (!directHero || !directJs) throw new Error('Missing direct resources');
    const directText = Buffer.from(
      (await vault.read(directJs.ticket, 'app.js')).bytes
    ).toString('utf8');
    expect(directText).toBe(
      `const a="${directHero.url}",b='/assets/missing',c=\`/assets/hero.png\`,re=/\\/assets\\/hero/;`
    );
    expect(directJs.digest).toBe(digestBytes(directText));
  });
});
