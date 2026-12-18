// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { sourceDigest } from '@baci/shared/experience';
import { describe, expect, it, vi } from 'vitest';
import { parseExperienceManifest } from '@/schemas/experience-manifest';
import { createTransientOutputStore } from '../../../tools/experience-runner/transient-output-store';
import { createLocalPrerenderPipeline } from './local-prerender-pipeline';
import { digestBytes } from './manifest-digest';
import { createPreviewVault } from './preview-service';
import { buildValidSyntheticWorkerRelease } from './verify-worker-release.test-support';

describe('local prerender pipeline Worker origin', () => {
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
