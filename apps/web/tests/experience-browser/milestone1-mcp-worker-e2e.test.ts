import { randomUUID } from 'node:crypto';
import { createEdgeCartClient } from '@baci/experience-sdk';
import { describe, expect, it } from 'vitest';
import {
  createOrbitExperienceManifest,
  createOrbitInitialAppSource,
  createOrbitPatchedAppSource,
  uploadAndAdoptManifestViaMcp,
} from '../../tools/experience-runner/milestone1-orbit-fixture';
import { startWorkerPreviewHarness } from '../../tools/experience-runner/worker-preview-harness';
import {
  createMemoryStorage,
  createPortableCartFetch,
  createPortableOrbitAnonClient,
  startPortableMcpTestCluster,
} from './milestone1-mcp-harness.test-support';
import {
  ACTOR_A_ID,
  ACTOR_B_ID,
  MERCHANT_A_ID,
  PRODUCT_ORBIT_ID,
  SECRET_COST_PRICE,
  VARIANT_OBSIDIAN_ID,
} from './milestone1-mcp-state.test-support';

describe('Milestone 1 portable MCP -> storefront-compiler -> Worker preview -> /cart#handoff -> RLS gate', () => {
  it('completes Merchant A upload/build/preview/patch/handoff and rejects Merchant B across MCP and private preview', async () => {
    const cluster = await startPortableMcpTestCluster();
    let activeHarness: Awaited<
      ReturnType<typeof startWorkerPreviewHarness>
    > | null = null;

    try {
      const { callMcpTool } = cluster;

      // 1. Merchant A uploads initial Orbit storefront over Streamable HTTP MCP
      const artifact1 = await uploadAndAdoptManifestViaMcp({
        callMcpTool,
        bearerToken: 'token.merchant.a',
        storefrontId: MERCHANT_A_ID,
        manifest: createOrbitExperienceManifest(createOrbitInitialAppSource()),
      });

      const job1 = await callMcpTool('token.merchant.a', 'build_experience', {
        storefrontId: MERCHANT_A_ID,
        artifactId: artifact1.artifactId,
        idempotencyKey: randomUUID(),
      });
      const built1 = await callMcpTool(
        'token.merchant.a',
        'finalize_experience_build',
        {
          storefrontId: MERCHANT_A_ID,
          jobId: (job1.value as { jobId: string }).jobId,
          idempotencyKey: randomUUID(),
        }
      );
      expect(built1.status).toBe('ok');
      const build1 = built1.value as { buildId: string; buildDigest: string };

      const preview1 = await callMcpTool(
        'token.merchant.a',
        'preview_experience',
        {
          storefrontId: MERCHANT_A_ID,
          buildId: build1.buildId,
          routeId: 'home',
          idempotencyKey: randomUUID(),
        }
      );
      expect(preview1.status).toBe('ok');

      // 2. Merchant A patches custom interaction via read_experience -> rebuild -> Worker preview
      const patched = await callMcpTool('token.merchant.a', 'read_experience', {
        storefrontId: MERCHANT_A_ID,
        operation: 'patch',
        baseDigest: artifact1.sourceDigest,
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
        files: [{ path: 'app.tsx', content: createOrbitPatchedAppSource() }],
      });
      expect(patched.status).toBe('ok');
      const artifact2Id = (patched.value as { artifactId: string }).artifactId;
      const artifact2Row = cluster.store.artifacts.get(artifact2Id);

      const job2 = await callMcpTool('token.merchant.a', 'build_experience', {
        storefrontId: MERCHANT_A_ID,
        artifactId: artifact2Id,
        idempotencyKey: randomUUID(),
      });
      const built2 = await callMcpTool(
        'token.merchant.a',
        'finalize_experience_build',
        {
          storefrontId: MERCHANT_A_ID,
          jobId: (job2.value as { jobId: string }).jobId,
          idempotencyKey: randomUUID(),
        }
      );
      expect(built2.status).toBe('ok');
      const build2 = built2.value as { buildId: string; buildDigest: string };
      expect(build2.buildDigest).not.toBe(build1.buildDigest);

      const preview2 = await callMcpTool(
        'token.merchant.a',
        'preview_experience',
        {
          storefrontId: MERCHANT_A_ID,
          buildId: build2.buildId,
          routeId: 'home',
          idempotencyKey: randomUUID(),
        }
      );
      expect(preview2.status).toBe('ok');
      const previewToken2 = cluster.previewTokens.get(build2.buildId) ?? '';

      const release2 = cluster.workerArtifacts.read({
        merchantId: MERCHANT_A_ID,
        buildId: build2.buildId,
        buildDigest: build2.buildDigest,
        sourceDigest: artifact2Row?.source_digest ?? '',
      });
      activeHarness = await startWorkerPreviewHarness({
        merchantId: MERCHANT_A_ID,
        merchantSlug: 'orbit-gadgets',
        ownerUserId: ACTOR_A_ID,
        previewToken: previewToken2,
        release: release2,
        anonClient: createPortableOrbitAnonClient(),
      });

      const homeRes = await activeHarness.fetch(
        new Request(
          `https://orbit-gadgets.mybaci.store/?preview_token=${previewToken2}`
        )
      );
      expect(homeRes.status).toBe(200);
      const homeHtml = await homeRes.text();
      expect(homeHtml).toContain('Orbit Flagship Devices');
      expect(homeHtml).toContain('Toggle Orbit Quick-Compare');
      expect(homeHtml).toContain('Orbit Pro X');
      expect(homeHtml).not.toContain(String(SECRET_COST_PRICE));
      expect(homeHtml).not.toContain('cost_price');

      const pdpRes = await activeHarness.fetch(
        new Request(
          `https://orbit-gadgets.mybaci.store/products/orbit-pro-x?preview_token=${previewToken2}`
        )
      );
      expect(pdpRes.status).toBe(200);
      expect(await pdpRes.text()).toContain('256GB Obsidian');

      // 3. True-404 on unknown route and unknown product handle
      for (const missingPath of [
        '/unknown-route',
        '/products/missing-device',
      ]) {
        const missingRes = await activeHarness.fetch(
          new Request(
            `https://orbit-gadgets.mybaci.store${missingPath}?preview_token=${previewToken2}`
          )
        );
        expect(missingRes.status).toBe(404);
      }

      // 4. Variant + quantity selection -> trusted /cart#handoff on orbit-gadgets.usebaci.com
      let navigatedUrl = '';
      const cartLines: Array<{
        productId: string;
        variantId?: string;
        quantity: number;
      }> = [];
      const edgeCart = createEdgeCartClient({
        merchantSlug: 'orbit-gadgets',
        storage: createMemoryStorage(),
        navigate: (url) => {
          navigatedUrl = url;
        },
        fetchImpl: createPortableCartFetch(cartLines),
      });
      expect(
        (
          await edgeCart.add({
            productId: PRODUCT_ORBIT_ID,
            variantId: VARIANT_OBSIDIAN_ID,
            quantity: 2,
          })
        ).status
      ).toBe('ok');
      expect((await edgeCart.openCheckout()).status).toBe('ok');
      expect(navigatedUrl).toBe(
        'https://orbit-gadgets.usebaci.com/cart#handoff=ch1.orbit_valid_secret_123456&hid=77777777-7777-4777-8777-777777777777'
      );
      expect(cartLines).toEqual([
        {
          productId: PRODUCT_ORBIT_ID,
          variantId: VARIANT_OBSIDIAN_ID,
          quantity: 2,
        },
      ]);

      // 5. Tenant Isolation Proof: Merchant B rejected across read, patch, preview, and URL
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
          await callMcpTool('token.merchant.b', 'read_experience', {
            storefrontId: MERCHANT_A_ID,
            ...crossArgs,
          })
        ).toMatchObject({ status: 'error', code: 'NOT_FOUND' });
      }
      expect(
        await callMcpTool('token.merchant.b', 'preview_experience', {
          storefrontId: MERCHANT_A_ID,
          buildId: build2.buildId,
          routeId: 'home',
          idempotencyKey: randomUUID(),
        })
      ).toMatchObject({ status: 'error', code: 'NOT_FOUND' });

      expect(
        (
          await activeHarness.fetch(
            new Request('https://orbit-gadgets.mybaci.store/')
          )
        ).status
      ).toBe(404);
      expect(
        (
          await activeHarness.fetch(
            new Request(
              `https://orbit-gadgets.mybaci.store/?preview_token=${previewToken2}`,
              { headers: { 'x-baci-preview-actor': ACTOR_B_ID } }
            )
          )
        ).status
      ).toBe(403);
    } finally {
      await activeHarness?.close();
      await cluster.close();
    }
  });
});
