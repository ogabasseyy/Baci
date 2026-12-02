// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const requireOwner = vi.hoisted(() => vi.fn(async (ctx: unknown) => ctx));
vi.mock('./authorization', () => ({ requireExperienceOwner: requireOwner }));

import { parseExperienceManifest } from '@/schemas/experience-manifest';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { startWorkerPreviewHarness } from '../../../tools/experience-runner/worker-preview-harness';
import { digestBytes } from './manifest-digest';
import { createPreviewVault } from './preview-service';
import { consumeWorkerPreviewLaunch } from './worker-preview-launch';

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

    // 1. Direct harness deadline returns 504 and disposes runtime
    const harness = await startWorkerPreviewHarness({
      merchantId: '11111111-1111-4111-8111-111111111111',
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-1',
      previewToken: 'prv_timeout_test_token_123456',
      release,
      dispatchTimeoutMs: 250,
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
  });
});
