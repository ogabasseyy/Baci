import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { uploadAndAdoptManifestViaMcp } from '../../tools/experience-runner/milestone1-mcp-upload.test-support';
import {
  createOrbitExperienceManifest,
  createOrbitInitialAppSource,
  createOrbitPatchedAppSource,
} from '../../tools/experience-runner/milestone1-orbit-fixture';
import { hydrateAndDriveOrbitPdpCheckout } from './milestone1-mcp-fakes.test-support';
import {
  createPortableCartFetch,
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

    try {
      const { callMcpTool } = cluster;

      // 1. Merchant A uploads initial Orbit storefront over Streamable HTTP MCP
      const artifact1 = await uploadAndAdoptManifestViaMcp({
        callMcpTool,
        bearerToken: 'token.merchant.a',
        storefrontId: MERCHANT_A_ID,
        manifest: createOrbitExperienceManifest(createOrbitInitialAppSource()),
      });

      // Stale expectedVersion=0 after adoption at v1 must conflict
      const staleAdopt = await callMcpTool(
        'token.merchant.a',
        'edit_experience',
        {
          storefrontId: MERCHANT_A_ID,
          operation: 'adopt-upload',
          artifactId: artifact1.artifactId,
          baseDigest: artifact1.sourceDigest,
          expectedVersion: 0,
          idempotencyKey: randomUUID(),
        }
      );
      expect(staleAdopt).toMatchObject({
        status: 'ok',
        value: { version: 1, conflict: true },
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
      const rawPreviewUrl1 = (preview1.value as { previewUrl: string })
        .previewUrl;
      const previewUrl1 = new URL(rawPreviewUrl1);
      expect(previewUrl1.pathname).toBe('/builder/experience/preview');
      expect(previewUrl1.searchParams.get('merchant')).toBe(MERCHANT_A_ID);
      expect(previewUrl1.searchParams.get('build')).toBe(build1.buildId);
      expect(previewUrl1.searchParams.get('routeId')).toBe('home');
      expect(previewUrl1.searchParams.get('preview_token')).toMatch(/^prv_/);

      // 2. Merchant A patches custom interaction via edit_experience -> rebuild -> Worker preview
      const patched = await callMcpTool('token.merchant.a', 'edit_experience', {
        storefrontId: MERCHANT_A_ID,
        operation: 'patch',
        baseDigest: artifact1.sourceDigest,
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
        files: [{ path: 'app.tsx', content: createOrbitPatchedAppSource() }],
      });
      expect(patched.status).toBe('ok');
      const artifact2Id = (patched.value as { artifactId: string }).artifactId;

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
      const rawPreviewUrl2 = (preview2.value as { previewUrl: string })
        .previewUrl;
      const previewUrl2 = new URL(rawPreviewUrl2);
      expect(previewUrl2.pathname).toBe('/builder/experience/preview');
      expect(previewUrl2.searchParams.get('merchant')).toBe(MERCHANT_A_ID);
      expect(previewUrl2.searchParams.get('build')).toBe(build2.buildId);
      const previewToken2 = previewUrl2.searchParams.get('preview_token') ?? '';
      expect(previewToken2).toMatch(/^prv_/);

      // Verify the owner preview launch path driven directly from previewUrl2
      const ownerLaunch = await cluster.openOwnerPreviewFromUrl(
        'token.merchant.a',
        rawPreviewUrl2
      );
      expect('renderMode' in ownerLaunch && ownerLaunch.renderMode).toBe(
        'worker'
      );
      const htmlTicket = new URL(ownerLaunch.src).pathname.split('/')[2] ?? '';
      const deliveredHomeHtml = Buffer.from(
        (await cluster.vault.read(htmlTicket, 'index.html')).bytes
      ).toString('utf8');
      expect(deliveredHomeHtml).toContain('Orbit Flagship Devices');
      expect(deliveredHomeHtml).toContain('Toggle Orbit Quick-Compare');
      expect(deliveredHomeHtml).toContain('Orbit Pro X');
      expect(deliveredHomeHtml).not.toContain(String(SECRET_COST_PRICE));
      expect(deliveredHomeHtml).not.toContain('cost_price');

      const jsResMeta = ownerLaunch.resources.find((r) => r.path === 'app.js');
      expect(jsResMeta).toBeDefined();
      const jsTicket =
        new URL(jsResMeta?.url ?? '').pathname.split('/')[2] ?? '';
      const deliveredClientCode = Buffer.from(
        (await cluster.vault.read(jsTicket, 'app.js')).bytes
      ).toString('utf8');

      const jobSource = cluster.store.jobs.get(
        (job2.value as { jobId: string }).jobId
      );
      if (!jobSource) throw new Error('Missing Worker preview build job');
      const activeSession = cluster.previewRegistry.getSession({
        merchantId: MERCHANT_A_ID,
        merchantSlug: 'orbit-gadgets',
        ownerUserId: ACTOR_A_ID,
        buildId: build2.buildId,
        buildDigest: build2.buildDigest,
        sourceDigest: jobSource.source_digest,
      });
      if (!activeSession) throw new Error('Missing Worker preview session');
      const pdpRes = await activeSession.harness.fetch(
        new Request(
          `https://orbit-gadgets.mybaci.store/products/orbit-pro-x?preview_token=${previewToken2}`
        )
      );
      expect(pdpRes.status).toBe(200);
      const pdpHtml = await pdpRes.text();
      expect(pdpHtml).toContain('256GB Obsidian');

      // 3. True-404 on unknown route and unknown product handle
      for (const missingPath of [
        '/unknown-route',
        '/products/missing-device',
      ]) {
        expect(
          (
            await activeSession.harness.fetch(
              new Request(
                `https://orbit-gadgets.mybaci.store${missingPath}?preview_token=${previewToken2}`
              )
            )
          ).status
        ).toBe(404);
      }

      // 4. Hydrate delivered client bundle on SSR PDP and drive variant + qty + checkout UI controls
      const cartLines: Array<{
        productId: string;
        variantId?: string;
        quantity: number;
      }> = [];
      const portableFetch = createPortableCartFetch(cartLines);
      expect(
        (
          await portableFetch(
            'https://api.usebaci.com/api/storefront/cart/handoff',
            {
              method: 'POST',
            }
          )
        ).status
      ).toBe(401);

      const handoffOut = await hydrateAndDriveOrbitPdpCheckout({
        pdpHtml,
        clientCode: deliveredClientCode,
        portableFetch,
      });
      expect(handoffOut).toBe(
        'https://orbit-gadgets.usebaci.com/cart#handoff=ch1.orbit_valid_secret_123456&hid=77777777-7777-4777-8777-777777777777'
      );
      expect(cartLines).toEqual([
        {
          productId: PRODUCT_ORBIT_ID,
          variantId: VARIANT_OBSIDIAN_ID,
          quantity: 2,
        },
      ]);

      // 5. Tenant Isolation Proof: Merchant B rejected across read, patch, preview, owner launch, and Worker session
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
          await callMcpTool(
            'token.merchant.b',
            crossArgs.operation === 'read'
              ? 'read_experience'
              : 'edit_experience',
            {
              storefrontId: MERCHANT_A_ID,
              ...crossArgs,
            }
          )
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
      await expect(
        cluster.openOwnerPreviewFromUrl('token.merchant.b', rawPreviewUrl2)
      ).rejects.toThrow('NOT_FOUND');

      expect(
        (
          await activeSession.harness.fetch(
            new Request('https://orbit-gadgets.mybaci.store/')
          )
        ).status
      ).toBe(404);
      expect(
        (
          await activeSession.harness.fetch(
            new Request(
              `https://orbit-gadgets.mybaci.store/?preview_token=${previewToken2}`,
              { headers: { 'x-baci-preview-actor': ACTOR_B_ID } }
            )
          )
        ).status
      ).toBe(403);
    } finally {
      await cluster.close();
    }
  });
});
