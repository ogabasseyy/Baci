import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:1';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'synthetic-disabled';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'local-disabled-no-admin-key';
  process.env.CART_SESSION_SECRET = 'a1b2c3d4e5f60718293a4b5c'.repeat(4);
  process.env.CART_PROOF_ENVIRONMENT = 'synthetic-milestone1-local';
  process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'usebaci.com';
  return { anonClient: null as SupabaseClient | null, getQuotes: vi.fn() };
});

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => fakes.anonClient,
}));
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => fakes.anonClient,
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => {
    throw new Error('ADMIN_FORBIDDEN');
  },
}));
vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: async () => null,
}));
vi.mock('@/lib/shipping', () => ({
  shippingService: { getQuotes: fakes.getQuotes },
}));
vi.mock('@/env', async (original) => ({
  ...(await original<object>()),
  getSupabaseUrl: () => process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
  getSupabaseAnonKey: () => process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
  getSupabaseServiceRoleKey: () => 'local-disabled-no-admin-key',
}));

import {
  createOrbitExperienceManifest,
  createOrbitInitialAppSource,
  createOrbitPatchedAppSource,
  uploadAndAdoptManifestViaMcp,
} from '../../tools/experience-runner/milestone1-orbit-fixture';
import { startWorkerPreviewHarness } from '../../tools/experience-runner/worker-preview-harness';
import {
  runPlaywrightDesktopMobileAndCartHandoff,
  verifyNativeHandoffRedeemCheckoutAndShipping,
} from './milestone1-browser-handoff.test-support';
import {
  SECRET_COST_PRICE,
  startMilestone1DatabaseCluster,
} from './milestone1-db-fixture.test-support';

it('Milestone 1 E2E: Merchant A MCP -> runsc compiler -> workerd preview -> desktop/mobile Playwright -> /cart#handoff -> native checkout/shipping, plus Merchant B RLS isolation', async () => {
  const cluster = await startMilestone1DatabaseCluster();
  let activeHarness: Awaited<
    ReturnType<typeof startWorkerPreviewHarness>
  > | null = null;

  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = cluster.api.url;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = cluster.api.anonKey;
    process.env.SUPABASE_AGENTIC_JWT_PRIVATE_JWK = JSON.stringify(
      cluster.api.privateJwk
    );
    fakes.anonClient = cluster.anonClient;
    fakes.getQuotes.mockResolvedValue({
      quotes: { featured: [], all: [] },
      sessionId: 'orbit-ship',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });

    const { callMcpTool, merchantA, productId } = cluster;

    // 1. Merchant A uploads initial Orbit storefront via Builder MCP -> runsc build -> preview
    const artifact1 = await uploadAndAdoptManifestViaMcp({
      callMcpTool,
      bearerToken: 'oauth.merchant.a',
      storefrontId: merchantA,
      manifest: createOrbitExperienceManifest(createOrbitInitialAppSource()),
    });

    const job1 = await callMcpTool('oauth.merchant.a', 'build_experience', {
      storefrontId: merchantA,
      artifactId: artifact1.artifactId,
      idempotencyKey: randomUUID(),
    });
    const built1 = await callMcpTool(
      'oauth.merchant.a',
      'finalize_experience_build',
      {
        storefrontId: merchantA,
        jobId: (job1.value as { jobId: string }).jobId,
        idempotencyKey: randomUUID(),
      }
    );
    expect(built1.status, JSON.stringify(built1)).toBe('ok');
    const build1 = built1.value as { buildId: string; buildDigest: string };

    // 2. Merchant A patches custom interaction via read_experience -> rebuild -> Worker preview
    const patched = await callMcpTool('oauth.merchant.a', 'read_experience', {
      storefrontId: merchantA,
      operation: 'patch',
      baseDigest: artifact1.sourceDigest,
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      files: [{ path: 'app.tsx', content: createOrbitPatchedAppSource() }],
    });
    expect(patched.status).toBe('ok');
    const artifact2Id = (patched.value as { artifactId: string }).artifactId;
    const artifact2SourceDigest = (
      await cluster.f.pool.query(
        'SELECT source_digest FROM public.experience_artifacts WHERE id = $1',
        [artifact2Id]
      )
    ).rows[0].source_digest as string;

    const job2 = await callMcpTool('oauth.merchant.a', 'build_experience', {
      storefrontId: merchantA,
      artifactId: artifact2Id,
      idempotencyKey: randomUUID(),
    });
    const built2 = await callMcpTool(
      'oauth.merchant.a',
      'finalize_experience_build',
      {
        storefrontId: merchantA,
        jobId: (job2.value as { jobId: string }).jobId,
        idempotencyKey: randomUUID(),
      }
    );
    expect(built2.status, JSON.stringify(built2)).toBe('ok');
    const build2 = built2.value as { buildId: string; buildDigest: string };
    expect(build2.buildDigest).not.toBe(build1.buildDigest);

    const preview2 = await callMcpTool(
      'oauth.merchant.a',
      'preview_experience',
      {
        storefrontId: merchantA,
        buildId: build2.buildId,
        routeId: 'home',
        idempotencyKey: randomUUID(),
      }
    );
    expect(preview2.status).toBe('ok');
    const previewToken2 = cluster.previewTokens.get(build2.buildId) ?? '';

    const release2 = cluster.workerArtifacts.read({
      merchantId: merchantA,
      buildId: build2.buildId,
      buildDigest: build2.buildDigest,
      sourceDigest: artifact2SourceDigest,
    });
    activeHarness = await startWorkerPreviewHarness({
      merchantId: merchantA,
      merchantSlug: 'orbit-gadgets',
      ownerUserId: cluster.actorA,
      previewToken: previewToken2,
      release: release2,
      anonClient: cluster.anonClient,
    });

    const homeCheck = await activeHarness.fetch(
      new Request(
        `https://orbit-gadgets.mybaci.store/?preview_token=${previewToken2}`
      )
    );
    expect(homeCheck.status).toBe(200);
    const homeHtml = await homeCheck.text();
    expect(homeHtml).not.toContain(String(SECRET_COST_PRICE));
    expect(homeHtml).not.toContain('cost_price');
    expect(
      (
        await activeHarness.fetch(
          new Request(
            `https://orbit-gadgets.mybaci.store/products/missing-sku?preview_token=${previewToken2}`
          )
        )
      ).status
    ).toBe(404);

    // 3 & 4. Desktop/Mobile Playwright + Cart Handoff + Native Redeem/Checkout/Shipping
    const issuedHandoffUrl = await runPlaywrightDesktopMobileAndCartHandoff({
      activeHarness,
      previewToken: previewToken2,
    });
    await verifyNativeHandoffRedeemCheckoutAndShipping({
      issuedHandoffUrl,
      merchantId: merchantA,
      productId,
    });

    expect(
      (await cluster.f.pool.query('SELECT count(*) FROM public.orders')).rows[0]
        .count
    ).toBe('0');
    expect(
      (
        await cluster.f.pool.query(
          'SELECT count(*) FROM public.experience_published_heads'
        )
      ).rows[0].count
    ).toBe('0');

    // 5. Tenant Isolation Proof: Merchant B rejected under PostgreSQL RLS + preview guard
    for (const crossArgs of [
      {
        operation: 'read',
        artifactId: artifact2Id,
        path: 'app.tsx',
        byteOffset: 0,
        maxBytes: 4096,
      },
      {
        operation: 'patch',
        baseDigest: artifact1.sourceDigest,
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
        files: [{ path: 'app.tsx', content: 'export default () => null;' }],
      },
    ]) {
      expect(
        await callMcpTool('oauth.merchant.b', 'read_experience', {
          storefrontId: merchantA,
          ...crossArgs,
        })
      ).toMatchObject({ status: 'error', code: 'NOT_FOUND' });
    }
    expect(
      await callMcpTool('oauth.merchant.b', 'preview_experience', {
        storefrontId: merchantA,
        buildId: build2.buildId,
        routeId: 'home',
        idempotencyKey: randomUUID(),
      })
    ).toMatchObject({ status: 'error', code: 'NOT_FOUND' });
    expect(
      (
        await activeHarness.fetch(
          new Request(
            `https://orbit-gadgets.mybaci.store/?preview_token=${previewToken2}`,
            { headers: { 'x-baci-preview-actor': cluster.actorB } }
          )
        )
      ).status
    ).toBe(403);
  } finally {
    fakes.anonClient = null;
    await activeHarness?.close();
    await cluster.close();
  }
}, 120_000);
