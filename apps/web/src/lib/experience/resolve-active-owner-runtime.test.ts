// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const routeDeps = vi.hoisted(() => ({
  supabase: null as SupabaseClient | null,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => routeDeps.supabase,
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: async () => ({ valid: true }),
}));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: async (
    _client: unknown,
    _user: string,
    options: { requestedMerchantId: string }
  ) => ({
    merchantId: options.requestedMerchantId,
    staffAccess: { isOwner: true },
  }),
}));

import { POST as approvalPost } from '@/app/api/builder-experience/approval/route';
import { POST as previewPost } from '@/app/api/builder-experience/preview/route';
import {
  createOrbitExperienceManifest,
  createOrbitInitialAppSource,
} from '../../../tools/experience-runner/milestone1-orbit-fixture';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { installExperienceOwnerRuntime } from './owner-runtime';
import { createWorkerReleaseArtifacts } from './worker-release-artifacts';

const ACCOUNT_ID = '17f9bcc57406cccc35f867a0545fa5ed';
const ZONE_ID = '22222222222222222222222222222222';
const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';
const BUILD_ID = '33333333-3333-4333-8333-333333333333';
const JOB_ID = '44444444-4444-4444-8444-444444444444';
const APPROVAL_ID = '55555555-5555-4555-8555-555555555555';

describe('resolveActiveExperienceOwnerRuntime via preview & approval routes', () => {
  const savedEnv = { ...process.env };
  let fetchSpy: ReturnType<typeof vi.spyOn> | undefined;

  afterEach(() => {
    fetchSpy?.mockRestore();
    process.env = { ...savedEnv };
  });

  it('executes WfP preview deploy, publication promotion, and mode-exit unpublish against SigV4 R2 and Cloudflare APIs through the HTTP routes', async () => {
    const manifest = createOrbitExperienceManifest(
      createOrbitInitialAppSource()
    );
    manifest.routes = [{ path: '/', view: 'home' }];
    const release = await compileExperienceWorkerRelease({
      manifest,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
    });
    const workerArtifacts = createWorkerReleaseArtifacts();
    workerArtifacts.retain({
      merchantId: MERCHANT_ID,
      buildId: BUILD_ID,
      buildDigest: release.buildDigest,
      sourceDigest: release.sourceDigest,
      release,
    });

    const r2Objects = new Map<
      string,
      { bytes: Uint8Array; ct: string; etag: string }
    >();
    let nextR2EtagSeq = 1;
    const cfUploads: string[] = [];
    const seenBearerTokens: string[] = [];
    let edgeEnabled = false;
    let merchantIsPublished = false;
    let failNextProdUpload = false;

    fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const headers = new Headers(init?.headers);
        if (url.includes('.r2.cloudflarestorage.com/')) {
          const key = decodeURIComponent(
            new URL(url).pathname.replace(/^\/baci-storefront-releases\//, '')
          );
          if (method === 'PUT') {
            const cur = r2Objects.get(key);
            const ifNoneMatch = headers.get('if-none-match');
            const ifMatch = headers.get('if-match');
            if (ifNoneMatch === '*' && cur !== undefined) {
              return new Response('PreconditionFailed', { status: 412 });
            }
            if (ifMatch !== null && cur?.etag !== ifMatch) {
              return new Response('PreconditionFailed', { status: 412 });
            }
            const etag = `"etag-${nextR2EtagSeq++}"`;
            r2Objects.set(key, {
              bytes: new Uint8Array(init?.body as ArrayBuffer),
              ct: headers.get('content-type') ?? 'application/octet-stream',
              etag,
            });
            return new Response(null, {
              status: 200,
              headers: { etag },
            });
          }
          if (method === 'GET' || method === 'HEAD') {
            const obj = r2Objects.get(key);
            return obj
              ? new Response(
                  method === 'HEAD' ? null : obj.bytes.slice().buffer,
                  {
                    status: 200,
                    headers: { 'content-type': obj.ct, etag: obj.etag },
                  }
                )
              : new Response('NoSuchKey', { status: 404 });
          }
          if (method === 'DELETE') {
            r2Objects.delete(key);
            return new Response(null, { status: 204 });
          }
        }
        if (url.includes('/workers/dispatch/namespaces/')) {
          if (failNextProdUpload && url.includes('baci-storefront-prod')) {
            failNextProdUpload = false;
            return new Response('cf transient 503', { status: 503 });
          }
          cfUploads.push(`${method} ${new URL(url).pathname}`);
          seenBearerTokens.push(headers.get('authorization') ?? '');
          return Response.json({ success: true, result: {} });
        }
        if (url.includes(`/zones/${ZONE_ID}/workers/routes`)) {
          return Response.json({
            success: true,
            result: method === 'GET' ? [] : { id: 'r1' },
          });
        }
        return Response.json({ success: true, result: {} });
      });

    const makeQuery = (row: unknown) => {
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        range: async () => ({ data: [], error: null }),
        in: () => Promise.resolve({ data: [], error: null }),
        contains: () => ({ limit: async () => ({ data: [], error: null }) }),
        maybeSingle: async () => ({ data: row, error: null }),
      };
      return q;
    };
    routeDeps.supabase = {
      auth: {
        getUser: async () => ({
          data: { user: { id: ACTOR_ID } },
          error: null,
        }),
      },
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (fn === 'resolve_storefront_edge_routing') {
          return {
            data: [
              {
                custom_domain: null,
                edge_enabled: edgeEnabled,
                is_published: merchantIsPublished,
              },
            ],
            error: null,
          };
        }
        if (fn === 'set_storefront_edge_serving_state') {
          edgeEnabled = Boolean(args.p_edge_enabled);
          return { data: null, error: null };
        }
        if (fn === 'record_storefront_worker_audit_log') {
          return { data: null, error: null };
        }
        return { data: [], error: null };
      },
      from: (table: string) => {
        if (table === 'merchants') {
          return makeQuery({
            id: MERCHANT_ID,
            user_id: ACTOR_ID,
            slug: 'orbit-gadgets',
            is_published: merchantIsPublished,
            custom_storefront_edge_enabled: edgeEnabled,
          });
        }
        if (table === 'experience_builds') {
          return makeQuery({
            id: BUILD_ID,
            job_id: JOB_ID,
            build_digest: release.buildDigest,
          });
        }
        if (table === 'experience_jobs') {
          return makeQuery({ id: JOB_ID, source_digest: release.sourceDigest });
        }
        if (table === 'experience_published_heads') {
          return makeQuery({
            merchant_id: MERCHANT_ID,
            build_id: BUILD_ID,
            publication_revision: 1,
          });
        }
        return makeQuery(null);
      },
    } as never as SupabaseClient;

    Object.assign(process.env, {
      STOREFRONT_WFP_LIFECYCLE_ENABLED: 'true',
      CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
      CLOUDFLARE_SAAS_ZONE_ID: ZONE_ID,
      R2_ACCESS_KEY_ID: 'r2-ak',
      R2_SECRET_ACCESS_KEY: 'r2-sk',
      CF_WFP_PREVIEW_TOKEN: 'preview-tok',
      CF_WFP_PROD_TOKEN: 'prod-tok',
      WFP_BROKER_AUDIT_TOKEN: 'audit-tok-1234567890',
    });

    let lifecycleLoadRow: Record<string, unknown> = {
      merchantId: MERCHANT_ID,
      buildId: BUILD_ID,
      action: 'publish',
      status: 'confirmation-required',
    };
    const cleanup = installExperienceOwnerRuntime({
      workerArtifacts,
      createPreviewLaunch: async () => ({ bindingId: 'bind-route-1' }),
      approval: {
        load: async () => ({ status: 'confirmation-required' }),
        confirm: async () => ({ version: 1 }),
        loadLifecycle: async () => lifecycleLoadRow,
        confirmPublication: async () => {
          lifecycleLoadRow = { ...lifecycleLoadRow, status: 'live' };
          return { status: 'live' };
        },
        confirmModeExit: async () => {
          lifecycleLoadRow = { ...lifecycleLoadRow, status: 'legacy' };
          return { status: 'legacy' };
        },
      },
    });

    try {
      const prevRes = await previewPost(
        new NextRequest('http://localhost/api/builder-experience/preview', {
          method: 'POST',
          body: JSON.stringify({ merchantId: MERCHANT_ID, buildId: BUILD_ID }),
        })
      );
      expect(prevRes.status).toBe(200);
      const prevBody = (await prevRes.json()) as {
        bindingId: string;
        wfpPreviewOrigin: string;
      };
      expect(prevBody.bindingId).toBe('bind-route-1');
      expect(prevBody.wfpPreviewOrigin).toContain('.baci-preview.com');
      const prevHostKey = `routing/previews/hosts/orbit-gadgets--${release.buildDigest.slice(0, 12)}.json`;
      const prevDescriptor = JSON.parse(
        new TextDecoder().decode(r2Objects.get(prevHostKey)?.bytes)
      ) as { requirePublishedState?: unknown };
      expect(prevDescriptor.requirePublishedState).toBe(false);

      // Rotating CF_WFP_PROD_TOKEN without changing account/access-key IDs invalidates cached runtime wrapper immediately,
      // and a transient edge-promotion failure after SQL commits to `live` recovers cleanly on retry without duplicating on subsequent replay
      merchantIsPublished = true;
      process.env.CF_WFP_PROD_TOKEN = 'rotated-prod-tok';
      failNextProdUpload = true;

      const failedPubRes = await approvalPost(
        new NextRequest('http://localhost/api/builder-experience/approval', {
          method: 'POST',
          body: JSON.stringify({
            action: 'confirm-publication',
            approvalId: APPROVAL_ID,
          }),
        })
      );
      expect(failedPubRes.status).not.toBe(200);
      expect(lifecycleLoadRow.status).toBe('live');
      expect(edgeEnabled).toBe(false);

      const pubRes = await approvalPost(
        new NextRequest('http://localhost/api/builder-experience/approval', {
          method: 'POST',
          body: JSON.stringify({
            action: 'confirm-publication',
            approvalId: APPROVAL_ID,
          }),
        })
      );
      expect(pubRes.status).toBe(200);
      expect(r2Objects.has('routing/slugs/orbit-gadgets.json')).toBe(true);
      expect(edgeEnabled).toBe(true);

      // Replay after convergence (`prior.status === 'live'`) short-circuits without re-uploading to Cloudflare
      const replayPubRes = await approvalPost(
        new NextRequest('http://localhost/api/builder-experience/approval', {
          method: 'POST',
          body: JSON.stringify({
            action: 'confirm-publication',
            approvalId: APPROVAL_ID,
          }),
        })
      );
      expect(replayPubRes.status).toBe(200);
      // 1 preview PUT, 1 ambiguous-503 reconciliation DELETE, 1 successful retry PUT, and 0 calls on replay
      expect(seenBearerTokens).toEqual([
        'Bearer preview-tok',
        'Bearer rotated-prod-tok',
        'Bearer rotated-prod-tok',
      ]);

      lifecycleLoadRow = {
        merchantId: MERCHANT_ID,
        effect: 'unpublish',
        status: 'confirmation-required',
      };
      const exitRes = await approvalPost(
        new NextRequest('http://localhost/api/builder-experience/approval', {
          method: 'POST',
          body: JSON.stringify({
            action: 'confirm-mode-exit',
            approvalId: APPROVAL_ID,
          }),
        })
      );
      expect(exitRes.status).toBe(200);
      expect(r2Objects.has('routing/slugs/orbit-gadgets.json')).toBe(false);
      expect(edgeEnabled).toBe(false);
      // 1 preview PUT + 1 ambiguous-503 reconciliation DELETE + 1 successful prod PUT
      expect(cfUploads).toHaveLength(3);

      // Fails closed with 503 when STOREFRONT_WFP_LIFECYCLE_ENABLED=true has missing R2 credentials
      delete process.env.R2_ACCESS_KEY_ID;
      const misconfiguredRes = await previewPost(
        new NextRequest('http://localhost/api/builder-experience/preview', {
          method: 'POST',
          body: JSON.stringify({ merchantId: MERCHANT_ID, buildId: BUILD_ID }),
        })
      );
      expect(misconfiguredRes.status).toBe(503);
    } finally {
      cleanup();
    }
  });
});
