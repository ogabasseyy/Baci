// @vitest-environment node
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { startWorkerPreviewHarness } from '../../../tools/experience-runner/worker-preview-harness';
import { createPreviewCatalogOutboundGuard } from '../../../tools/experience-runner/worker-preview-helpers';
import type { PreviewFile } from './preview-service';
import { retainWorkerPreviewCatalogImages } from './worker-preview-catalog-images';

const MERCHANT_ID = '20000000-0000-4000-8000-000000000001';

describe('worker-preview catalog image collision/quota budgets and outbound RPC caps', () => {
  it('avoids colliding with declared catimg-<hash> assets and substitutes placeholders when image byte budget or vault quota is reached', async () => {
    const imgUrl1 = 'https://cdn.example.com/phone-1.png';
    const imgUrl2 = 'https://cdn.example.com/phone-2.png';
    const imgUrl3 = 'https://cdn.example.com/phone-3.png';
    const hash1 = createHash('sha256')
      .update(imgUrl1)
      .digest('hex')
      .slice(0, 24);
    const collidingId = `catimg-${hash1}`;
    const assetEntries: Record<string, string> = {
      [collidingId]:
        'https://output.baci-runtime.test/resource/merchant-owned-asset',
    };
    const registeredFiles: PreviewFile[] = [];
    const html = await retainWorkerPreviewCatalogImages({
      html: `<img src="${imgUrl1}"><img src="${imgUrl2}"><img src="${imgUrl3}">`,
      previewCatalog: {
        revision: '1',
        products: [
          { id: '1', slug: 's1', name: 'P1', imageUrl: imgUrl1, variants: [] },
          { id: '2', slug: 's2', name: 'P2', imageUrl: imgUrl2, variants: [] },
          { id: '3', slug: 's3', name: 'P3', imageUrl: imgUrl3, variants: [] },
        ],
        facets: { brands: [], conditions: [], totalMatches: 3 },
      },
      assetEntries,
      declaredAssetIds: new Set([collidingId]),
      maxTotalImageBytes: 900 * 1024,
      registerAsset: (file) => {
        if (file.path.includes('catimg-') && file.bytes.byteLength > 600_000) {
          throw new Error('QUOTA_EXCEEDED');
        }
        registeredFiles.push(file);
        return {
          url: `https://output.baci-runtime.test/resource/${file.path}`,
        };
      },
      fetchCatalogImage: async (url) => ({
        bytes: new Uint8Array(url === imgUrl3 ? 700_000 : 500_000),
        mime: 'image/png',
      }),
    });

    // Declared colliding catimg-<hash> is untouched; catalog image gets -2 suffix
    expect(assetEntries[collidingId]).toBe(
      'https://output.baci-runtime.test/resource/merchant-owned-asset'
    );
    expect(assetEntries[`${collidingId}-2`]).toBe(
      `https://output.baci-runtime.test/resource/assets/${collidingId}-2`
    );
    // imgUrl2 exceeded 900 KiB budget (500 + 500 > 900) and imgUrl3 threw QUOTA_EXCEEDED -> both substituted cleanly
    expect(html).toContain('/assets/catimg-fallback');
    expect(
      registeredFiles.reduce((sum, f) => sum + f.bytes.byteLength, 0)
    ).toBeLessThanOrEqual(500_100);

    // When PreviewVault cannot even register the 68-byte placeholder, external image references are stripped (never data: URLs)
    const hardQuotaProducts = [
      {
        id: 'q1',
        slug: 'q-slug',
        name: 'Quota Phone',
        imageUrl: imgUrl1,
        image: { assetId: 'gen-q1', alt: 'Quota Phone' },
        variants: [],
      },
    ];
    const hardQuotaAssets: Record<string, string> = {
      'gen-q1': imgUrl1,
    };
    const strippedHtml = await retainWorkerPreviewCatalogImages({
      html: `<main><img src="${imgUrl1}" alt="Quota Phone"></main>`,
      previewCatalog: {
        revision: '1',
        products: hardQuotaProducts,
        facets: { brands: [], conditions: [], totalMatches: 1 },
      },
      assetEntries: hardQuotaAssets,
      declaredAssetIds: new Set(),
      registerAsset: () => {
        throw new Error('QUOTA_EXCEEDED');
      },
      fetchCatalogImage: async () => ({
        bytes: new Uint8Array([137, 80, 78, 71]),
        mime: 'image/png',
      }),
    });
    expect(strippedHtml).not.toContain('data:');
    expect(strippedHtml).not.toContain(imgUrl1);
    expect(strippedHtml).toBe('<main><img alt="Quota Phone"></main>');
    expect(hardQuotaProducts[0]?.imageUrl).toBe('');
    expect(hardQuotaProducts[0]?.image).toBeNull();
    expect(hardQuotaAssets['gen-q1']).toBeUndefined();
  });

  it('caps concurrent and total catalog egress per Worker preview and aborts outstanding RPC signals on timeout', async () => {
    const release = await compileExperienceWorkerRelease({
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
      manifest: {
        format: 'baci.experience/v2',
        runtime: 'react-browser-sandbox/v1',
        sdkVersion: 'commerce-bridge/v1',
        entry: 'app.tsx',
        files: [
          {
            path: 'app.tsx',
            content: `
export default function App() {
  void Promise.all(
    Array.from({ length: 40 }, (_, i) =>
      fetch('https://catalog.baci.internal/v1/search?q=item' + i).catch(() => null)
    )
  );
  return <main>Bounded Egress</main>;
}`,
          },
        ],
        packages: [],
        routes: [{ path: '/', view: 'home' }],
        assets: [],
        capabilities: ['catalog.read'],
      },
    });
    let rpcCalls = 0;
    let inFlight = 0;
    let maxObservedConcurrency = 0;
    const observedSignals: AbortSignal[] = [];
    const harness = await startWorkerPreviewHarness({
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      ownerUserId: 'owner-1',
      previewToken: 'preview-egress-cap-token-123456',
      release,
      dispatchTimeoutMs: 1500,
      anonClient: {
        rpc: () => {
          rpcCalls += 1;
          inFlight += 1;
          if (inFlight > maxObservedConcurrency)
            maxObservedConcurrency = inFlight;
          let attached: AbortSignal | undefined;
          const builder = {
            abortSignal(sig: AbortSignal) {
              attached = sig;
              observedSignals.push(sig);
              return builder;
            },
            // biome-ignore lint/suspicious/noThenProperty: PostgrestFilterBuilder mock
            then<T1, T2>(
              onFulfilled?: ((v: unknown) => T1 | PromiseLike<T1>) | null,
              onRejected?: ((e: unknown) => T2 | PromiseLike<T2>) | null
            ) {
              return new Promise((resolve) => {
                const done = () => {
                  inFlight -= 1;
                  resolve({
                    data: {
                      merchantId: MERCHANT_ID,
                      generation: 1,
                      availabilityGeneration: 1,
                      categoryExists: true,
                      products: [],
                      facets: { brands: [], conditions: [], totalMatches: 0 },
                    },
                    error: null,
                  });
                };
                if (attached)
                  attached.addEventListener('abort', done, { once: true });
                setTimeout(done, 5000);
              }).then(onFulfilled, onRejected);
            },
          };
          return builder;
        },
      } as unknown as SupabaseClient,
    });
    try {
      const res = await harness.fetch(
        new Request(
          'https://orbit-gadgets.mybaci.store/?preview_token=preview-egress-cap-token-123456'
        )
      );
      expect([200, 504]).toContain(res.status);
      if (res.status === 200) {
        expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      }
      await harness.close();
      expect(maxObservedConcurrency).toBeLessThanOrEqual(4);
      expect(rpcCalls).toBeLessThanOrEqual(16);
      for (const sig of observedSignals) {
        expect(sig.aborted).toBe(true);
      }
    } finally {
      await harness.close();
    }

    // Replenishing window resets cleanly for subsequent preview navigations
    let clock = 1000;
    const guard = createPreviewCatalogOutboundGuard({
      maxConcurrency: 2,
      maxPerWindow: 2,
      windowMs: 5000,
      now: () => clock,
    });
    const a1 = guard.acquire();
    const a2 = guard.acquire();
    expect(a1).not.toBeNull();
    expect(a2).not.toBeNull();
    expect(guard.acquire()).toBeNull();
    if (a1) guard.release(a1);
    if (a2) guard.release(a2);
    expect(guard.acquire()).toBeNull();
    clock += 5000;
    const a3 = guard.acquire();
    expect(a3).not.toBeNull();
    if (a3) guard.release(a3);
  });
});
