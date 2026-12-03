// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sourceDigest } from '@baci/shared/experience';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { parseExperienceManifest } from '@/schemas/experience-manifest';
import { createRunnerHandler } from '../../../tools/experience-runner/runner-transport';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { createTransientOutputStore } from '../../../tools/experience-runner/transient-output-store';
import { digestBytes } from './manifest-digest';
import type { createPreviewLaunch } from './preview-launch';
import { createProductionExperienceIntegration } from './production-integration';

const directories: string[] = [];

afterEach(() => {
  for (const dir of directories.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('worker-preview-launch + production composition', () => {
  it('compiles Worker release in production finalizeBuild, records workerBuildDigest, and serves workerd SSR + client bundle via createPreviewLaunch and deliver', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'baci-prod-worker-e2e-'));
    directories.push(directory);
    const merchantId = '11111111-1111-4111-8111-111111111111';
    const jobId = '22222222-2222-4222-8222-222222222222';
    const buildId = '33333333-3333-4333-8333-333333333333';
    const artifactId = '44444444-4444-4444-8444-444444444444';
    const retryKey = '55555555-5555-4555-8555-555555555555';
    const attemptNonce = '66666666-6666-4666-8666-666666666666';

    const manifest = parseExperienceManifest({
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'app.tsx',
      files: [
        {
          path: 'app.tsx',
          content:
            'export default function App({ catalog }: { catalog: { products: Array<{ name: string }> } }) { return <main><h1>Prod Worker:{catalog.products[0]?.name}</h1></main>; }',
        },
      ],
      packages: [{ name: 'react', versionRef: 'platform-pinned' }],
      routes: [{ path: '/', view: 'home' }],
      assets: [],
      capabilities: ['catalog.read'],
    });
    const manifestSourceDigest = sourceDigest(manifest);
    const compiledWorker = await compileExperienceWorkerRelease({
      manifest,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
      previewOrigin: 'https://builder.baci.test',
    });

    const js = 'export default function Legacy(){}';
    const css = 'body{margin:0}';
    const buildDigest = digestBytes(`${js}\0${css}`);
    const candidate = {
      javascript: js,
      css,
      imports: [],
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
      digest: buildDigest,
    };

    const runnerKey = new Uint8Array(32).fill(1);
    const toolchainDigest = 'a'.repeat(64);
    const runnerKinds: string[] = [];
    const runnerHandler = createRunnerHandler({
      key: runnerKey,
      toolchainDigest,
      execute: async (kind) => {
        runnerKinds.push(kind);
        const output =
          kind === 'storefront-worker-build'
            ? compiledWorker
            : kind === 'prerender-build'
              ? { client: candidate, renderer: candidate }
              : kind === 'prerender'
                ? { format: 'baci-prerender/v1', html: '<main>Legacy</main>' }
                : {
                    status: 'passed',
                    buildDigest: candidate.digest,
                    screenshot: Buffer.from('89504e470d0a1a0a', 'hex').toString(
                      'base64'
                    ),
                  };
        return { jobId: randomUUID(), wallMs: 5, output };
      },
    });
    const runnerFetch = vi.fn<typeof fetch>((input, init) =>
      runnerHandler(new Request(String(input), init))
    );

    const recordVerifiedEvidence = vi.fn(async () => {});
    const integration = createProductionExperienceIntegration({
      hostOrigin: 'https://builder.baci.test',
      executionOrigin: 'https://output.baci-runtime.test',
      canonicalBase: (slug) => `https://${slug}.mybaci.store`,
      artifactDirectory: directory,
      publicClient: {
        rpc: vi.fn(async () => ({ data: true, error: null })),
      } as never,
      authenticate: vi.fn(),
      resolveUserClient: vi.fn(),
      legacyGateway: vi.fn(),
      approval: {
        load: vi.fn(),
        confirm: vi.fn(),
        loadLifecycle: vi.fn(),
        confirmPublication: vi.fn(),
        confirmModeExit: vi.fn(),
      },
      runner: {
        endpoint: 'https://runner.baci-runtime.test/v1/execute',
        key: new Uint8Array(32).fill(1),
        toolchainDigest: 'a'.repeat(64),
        fetch: runnerFetch,
      },
      build: {
        key: new Uint8Array(32).fill(2),
        toolchainDigest: 'a'.repeat(64),
        transient: createTransientOutputStore(),
        recordVerifiedEvidence,
      },
      bootstrap: async () => ({
        merchantSlug: 'orbit-gadgets',
        currency: 'NGN',
        capabilities: ['catalog.read'],
        route: {
          epoch: 1,
          routeId: 'home',
          canonicalPath: '/',
          params: {},
          publicDataRevision: '1:1',
        },
        catalog: {
          revision: '1:1',
          products: [
            {
              id: 'prod-1',
              slug: 'orbit-x1',
              name: 'Orbit X1 Edge',
              price: 950000,
              currency: 'NGN',
              image: null,
              variants: [],
            },
          ],
        },
      }),
      recordCapture: vi.fn(),
    });

    let jobStatus = 'queued';
    const ctx = {
      merchantId,
      actorUserId: 'owner-user',
      requestOrigin: 'https://builder.baci.test',
      supabase: {
        auth: {
          getUser: async () => ({
            data: { user: { id: 'owner-user' } },
            error: null,
          }),
        },
        rpc: vi.fn(async (name: string) => {
          if (name === 'experience_claim_build') {
            jobStatus = 'running';
            return {
              data: {
                id: jobId,
                artifact_id: artifactId,
                source_digest: manifestSourceDigest,
                attempt_nonce: attemptNonce,
                status: 'running',
                expires_at: '2099-01-01T00:00:00.000Z',
              },
              error: null,
            };
          }
          if (name === 'experience_finalize_build') {
            jobStatus = 'finalized';
            return { data: buildId, error: null };
          }
          if (name === 'experience_create_preview_binding') {
            return { data: 'binding-1', error: null };
          }
          return { data: true, error: null };
        }),
        from: (table: string) => {
          const q = {
            select: () => q,
            eq: () => q,
            limit: async () => ({
              data: [
                {
                  path: 'app.js',
                  mime: 'text/javascript',
                  bytes: `\\x${Buffer.from(js).toString('hex')}`,
                  digest: digestBytes(js),
                },
                {
                  path: 'app.css',
                  mime: 'text/css',
                  bytes: `\\x${Buffer.from(css).toString('hex')}`,
                  digest: digestBytes(css),
                },
              ],
              error: null,
            }),
            maybeSingle: async () => ({
              error: null,
              data:
                table === 'merchants'
                  ? { slug: 'orbit-gadgets' }
                  : table === 'experience_jobs'
                    ? {
                        id: jobId,
                        artifact_id: artifactId,
                        source_digest: manifestSourceDigest,
                        attempt_nonce: attemptNonce,
                        status: jobStatus,
                        expires_at: '2099-01-01T00:00:00.000Z',
                      }
                    : table === 'experience_builds'
                      ? {
                          id: buildId,
                          build_digest: buildDigest,
                          job_id: jobId,
                          host_origin: 'https://orbit-gadgets.mybaci.store',
                        }
                      : { manifest },
            }),
          };
          return q;
        },
      } as never,
    };

    const finalize = integration.composition.dispatcher.finalizeBuild;
    if (!finalize) throw new Error('Missing finalizeBuild');
    const finalized = await finalize(ctx, {
      jobId,
      idempotencyKey: retryKey,
    });
    expect(finalized.buildId).toBe(buildId);
    expect(
      runnerKinds.filter((k) => k === 'storefront-worker-build')
    ).toHaveLength(2);
    expect(recordVerifiedEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        workerBuildDigest: compiledWorker.buildDigest,
      })
    );

    const launch = (await integration.composition.owner.createPreviewLaunch(
      ctx,
      { buildId, routeId: 'home' }
    )) as Awaited<ReturnType<typeof createPreviewLaunch>>;
    expect('renderMode' in launch && launch.renderMode).toBe('worker');

    const htmlRes = await integration.deliver(new Request(launch.src));
    expect(htmlRes.status).toBe(200);
    const html = (await htmlRes.text()).replaceAll('<!-- -->', '');
    expect(html).toContain('Prod Worker:Orbit X1 Edge');
    expect(html).not.toContain('<main>Legacy</main>');

    const jsResource = launch.resources.find((r) => r.path === 'app.js');
    expect(jsResource).toBeDefined();
    const jsRes = await integration.deliver(
      new Request(jsResource?.url ?? '', {
        headers: { origin: 'https://builder.baci.test' },
      })
    );
    expect(jsRes.status).toBe(200);
    expect(await jsRes.text()).toBe(compiledWorker.clientCode);

    integration.dispose();
  });
});
