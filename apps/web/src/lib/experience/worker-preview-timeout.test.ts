// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const requireOwner = vi.hoisted(() => vi.fn(async (ctx: unknown) => ctx));
vi.mock('./authorization', () => ({ requireExperienceOwner: requireOwner }));

import { parseExperienceManifest } from '@/schemas/experience-manifest';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { startWorkerPreviewHarness } from '../../../tools/experience-runner/worker-preview-harness';
import { digestBytes } from './manifest-digest';
import { createPreviewVault } from './preview-service';
import { buildValidSyntheticWorkerRelease } from './verify-worker-release.test-support';
import {
  consumeWorkerPreviewLaunch,
  createWorkerPreviewSessionRegistry,
} from './worker-preview-launch';
import { createWorkerReleaseArtifacts } from './worker-release-artifacts';

describe('worker-preview execution deadline', () => {
  it('enforces a strict render deadline and disposes wedged workerd isolates when merchant code loops indefinitely', async () => {
    const manifest = parseExperienceManifest({
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'app.tsx',
      files: [
        {
          path: 'app.tsx',
          content:
            'export default function Hang({ pathname }: { pathname?: string }) { if (pathname === "/") { while (true) {} } return <main>OK</main>; }',
        },
      ],
      packages: [{ name: 'react', versionRef: 'platform-pinned' }],
      routes: [{ path: '/', view: 'home' }],
      assets: [],
      capabilities: ['catalog.read'],
    });

    const release = await compileExperienceWorkerRelease({
      manifest,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });

    // A healthy worker must boot before we can test a hung request. The
    // harness shares its dispatch budget with startup, including cold CI boots.
    const healthyBootBudgetMs = 1000;

    // 1. Direct harness deadline returns 504 and disposes runtime
    const harness = await startWorkerPreviewHarness({
      merchantId: '11111111-1111-4111-8111-111111111111',
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-1',
      previewToken: 'prv_timeout_test_token_123456',
      release,
      dispatchTimeoutMs: healthyBootBudgetMs,
      anonClient: {
        rpc: () =>
          Promise.resolve({
            data: {
              merchantId: '11111111-1111-4111-8111-111111111111',
              generation: 1,
              availabilityGeneration: 1,
              categoryExists: true,
              products: [],
              facets: { brands: [], conditions: [], totalMatches: 0 },
            },
            error: null,
          }),
      } as never,
    });
    const started = Date.now();
    const res = await harness.fetch(
      new Request(
        'https://orbit-gadgets.mybaci.store/?preview_token=prv_timeout_test_token_123456'
      )
    );
    expect(res.status).toBe(504);
    expect(Date.now() - started).toBeLessThan(3000);
    const afterRes = await harness.fetch(
      new Request(
        'https://orbit-gadgets.mybaci.store/?preview_token=prv_timeout_test_token_123456'
      )
    );
    expect(afterRes.status).toBe(503);
    await harness.close();

    // 2. consumeWorkerPreviewLaunch deadline fails closed with BUILD_FAILED
    const vault = createPreviewVault({
      now: Date.now,
      isActive: async () => true,
      origin: 'http://127.0.0.1:4101',
    });
    const jsBytes = Buffer.from(release.clientCode, 'utf8');
    const ref = vault.create({
      ownerId: 'owner-1',
      merchantId: '11111111-1111-4111-8111-111111111111',
      bindingId: 'binding-timeout',
      buildDigest: 'a'.repeat(64),
      files: [
        {
          path: 'app.js',
          mime: 'text/javascript',
          bytes: jsBytes,
          digest: digestBytes(jsBytes),
        },
      ],
    });
    await expect(
      consumeWorkerPreviewLaunch(
        {
          actorUserId: 'owner-1',
          merchantId: '11111111-1111-4111-8111-111111111111',
        } as never,
        {
          buildId: 'build-timeout',
          buildDigest: 'a'.repeat(64),
          manifest,
          routeId: 'home',
          ref,
          release,
        },
        vault,
        {
          merchantSlug: 'orbit-gadgets',
          renderTimeoutMs: 250,
          bootstrap: async () => ({
            route: {
              epoch: 1,
              routeId: 'home',
              canonicalPath: '/',
              params: {},
              publicDataRevision: '1',
            },
            catalog: { revision: '1', products: [] },
            capabilities: ['catalog.read'],
          }),
        }
      )
    ).rejects.toThrow('BUILD_FAILED');

    // 3. Top-level module initialization stall (mf.ready) and synchronous init throws dispose cleanly
    const initThrowRelease = buildValidSyntheticWorkerRelease(
      'init-throw',
      'throw new Error("init-boom");\n'
    );
    await expect(
      startWorkerPreviewHarness({
        merchantId: '11111111-1111-4111-8111-111111111111',
        merchantSlug: 'orbit-gadgets',
        ownerUserId: 'owner-1',
        previewToken: 'prv_init_throw_token_123456',
        release: initThrowRelease,
        dispatchTimeoutMs: 1000,
        anonClient: { rpc: async () => ({ data: null, error: null }) } as never,
      })
    ).rejects.toThrow(/init-boom/);

    const initHangRelease = buildValidSyntheticWorkerRelease(
      'init-hang',
      'while (true) {}\n'
    );
    const initStart = Date.now();
    await expect(
      startWorkerPreviewHarness({
        merchantId: '11111111-1111-4111-8111-111111111111',
        merchantSlug: 'orbit-gadgets',
        ownerUserId: 'owner-1',
        previewToken: 'prv_init_hang_token_123456',
        release: initHangRelease,
        dispatchTimeoutMs: 250,
        anonClient: { rpc: async () => ({ data: null, error: null }) } as never,
      })
    ).rejects.toThrow('WORKER_PREVIEW_TIMEOUT');
    expect(Date.now() - initStart).toBeLessThan(3000);

    // 4. Session registry replaces disposed harness on same-build retry and closes in-flight startups on closeAll()
    const artifacts = createWorkerReleaseArtifacts();
    const conditionalManifest = parseExperienceManifest({
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'app.tsx',
      files: [
        {
          path: 'app.tsx',
          content:
            'export default function Conditional({ pathname }: { pathname?: string }) { if (pathname === "/hang") { while (true) {} } return <main>Healthy</main>; }',
        },
      ],
      packages: [{ name: 'react', versionRef: 'platform-pinned' }],
      routes: [
        { path: '/', view: 'home' },
        { path: '/hang', view: 'editorial' },
      ],
      assets: [],
      capabilities: ['catalog.read'],
    });
    const conditionalRelease = await compileExperienceWorkerRelease({
      manifest: conditionalManifest,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });
    artifacts.retain({
      merchantId: '11111111-1111-4111-8111-111111111111',
      buildId: 'build-retry',
      buildDigest: 'b'.repeat(64),
      sourceDigest: conditionalRelease.sourceDigest,
      release: conditionalRelease,
    });
    const registry = createWorkerPreviewSessionRegistry({
      workerArtifacts: artifacts,
      anonClient: {
        rpc: async () => ({
          data: {
            merchantId: '11111111-1111-4111-8111-111111111111',
            generation: 1,
            availabilityGeneration: 1,
            categoryExists: true,
            products: [],
            facets: { brands: [], conditions: [], totalMatches: 0 },
          },
          error: null,
        }),
      } as never,
    });
    const lookup = {
      merchantId: '11111111-1111-4111-8111-111111111111',
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-1',
      buildId: 'build-retry',
      buildDigest: 'b'.repeat(64),
      sourceDigest: conditionalRelease.sourceDigest,
    };
    const s1 = await registry.issueSession({
      ...lookup,
      dispatchTimeoutMs: healthyBootBudgetMs,
    });
    const timedOut = await s1.harness.fetch(
      new Request(
        `https://orbit-gadgets.mybaci.store/hang?preview_token=${s1.previewToken}`
      )
    );
    expect(timedOut.status).toBe(504);
    expect(s1.harness.isDisposed()).toBe(true);
    expect(registry.getSession(lookup)).toBeUndefined();

    const s2 = await registry.issueSession({
      merchantId: '11111111-1111-4111-8111-111111111111',
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-1',
      buildId: 'build-retry',
      buildDigest: 'b'.repeat(64),
      sourceDigest: conditionalRelease.sourceDigest,
      dispatchTimeoutMs: healthyBootBudgetMs,
    });
    expect(s2.harness).not.toBe(s1.harness);
    const healthy = await s2.harness.fetch(
      new Request(
        `https://orbit-gadgets.mybaci.store/?preview_token=${s2.previewToken}`
      )
    );
    expect(healthy.status).toBe(200);
    await registry.closeAll();
  });
});
