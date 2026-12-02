// @vitest-environment node
import type {
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import { describe, expect, it, vi } from 'vitest';
import { createProductionPreviewDelivery } from '../../../tools/experience-runner/preview-delivery';
import { compileExperienceWorkerRelease } from '../../../tools/experience-runner/storefront-compiler-bridge';
import { digestBytes } from './manifest-digest';
import { createPreviewVault } from './preview-service';
import { verifyCompiledWorkerRelease } from './verify-worker-release';
import { replaceCompleteUrlTokens } from './worker-preview-catalog-images';
import { consumeWorkerPreviewLaunch } from './worker-preview-launch';

describe('worker-preview CSP-compatible catalog image delivery', () => {
  it('retains external catalog imageUrls into PreviewVault resources under executionOrigin', async () => {
    // Single-pass complete URL token replacement preserves longer shared-prefix URLs
    const prefixRewrites = new Map<string, string>([
      [
        'https://cdn.example.com/images/phone',
        'https://out.test/resource/1/assets/catimg-a',
      ],
      [
        'https://cdn.example.com/images/phone-case',
        'https://out.test/resource/2/assets/catimg-b',
      ],
    ]);
    expect(
      replaceCompleteUrlTokens(
        '<img src="https://cdn.example.com/images/phone"><img src="https://cdn.example.com/images/phone-case"><script>const u=`https://cdn.example.com/images/phone`;</script><a href="https://cdn.example.com/images/phone-guide">Guide</a>',
        prefixRewrites
      )
    ).toBe(
      '<img src="https://out.test/resource/1/assets/catimg-a"><img src="https://out.test/resource/2/assets/catimg-b"><script>const u=`https://out.test/resource/1/assets/catimg-a`;</script><a href="https://cdn.example.com/images/phone-guide">Guide</a>'
    );

    const manifest: ExperienceManifest = {
      format: 'baci.experience/v2',
      runtime: 'react-browser-sandbox/v1',
      sdkVersion: 'commerce-bridge/v1',
      entry: 'src/App.tsx',
      files: [
        {
          path: 'src/App.tsx',
          content: `import { useAssetUrl } from '@baci/experience-sdk';
interface Props { products?: Array<{ slug: string; imageUrl?: string; image?: { assetId: string } | null }>; }
export default function CatalogImgApp({ products = [] }: Props) {
  const first = products[0];
  const assetSrc = useAssetUrl(first?.image?.assetId ?? '');
  return (<main><img id="prod-img" src={assetSrc || first?.imageUrl || ''} alt="Phone" /></main>);
}`,
        },
      ],
      packages: [
        { name: 'react', versionRef: 'platform-pinned' },
        { name: '@baci/experience-sdk', versionRef: 'platform-pinned' },
      ],
      routes: [{ path: '/', view: 'home' }],
      assets: [],
      capabilities: ['catalog.read'],
    };

    const release = verifyCompiledWorkerRelease(
      await compileExperienceWorkerRelease({
        manifest,
        merchantSlug: 'orbit-gadgets',
        mode: 'full-code',
        hostOrigin: 'https://orbit-gadgets.mybaci.store',
        previewOrigin: 'https://builder.usebaci.com',
      })
    );

    const executionOrigin = 'https://output.baci-runtime.test';
    const vault = createPreviewVault({
      origin: executionOrigin,
      now: Date.now,
      isActive: async () => true,
    });
    const delivery = createProductionPreviewDelivery({
      vault,
      executionOrigin,
      hostOrigins: ['https://builder.usebaci.com'],
    });

    const jsBytes = Buffer.from(release.clientCode, 'utf8');
    const ref = vault.create({
      ownerId: '10000000-0000-4000-8000-000000000001',
      merchantId: '20000000-0000-4000-8000-000000000001',
      bindingId: '30000000-0000-4000-8000-000000000099',
      buildDigest: 'f'.repeat(64),
      files: [
        {
          path: 'app.js',
          mime: 'text/javascript',
          bytes: jsBytes,
          digest: digestBytes(jsBytes),
        },
      ],
    });

    const externalImageUrl =
      'https://project.supabase.co/storage/v1/object/public/products/orbit-phone.webp';
    const fakeWebpBytes = Buffer.from('RIFF_WEBP_TEST_IMAGE');

    const anonClient = {
      rpc: vi.fn(async () => ({
        data: {
          merchantId: '20000000-0000-4000-8000-000000000001',
          generation: 1,
          availabilityGeneration: 1,
          categoryExists: true,
          products: [
            {
              id: 'prod-1',
              slug: 'orbit-phone',
              name: 'Orbit Phone',
              price: 850000,
              priceNgn: 850000,
              currency: 'NGN',
              available: true,
              inStock: true,
              imageUrl: externalImageUrl,
              imageAlt: 'Orbit Phone',
              variants: [],
            },
          ],
          facets: { brands: [], conditions: [], totalMatches: 1 },
        },
        error: null,
      })),
    } as never;

    const bootstrap: PublicBootstrap = {
      merchantSlug: 'orbit-gadgets',
      assets: {},
      capabilities: ['catalog.read'],
      currency: 'NGN',
      route: {
        epoch: 1,
        routeId: 'home',
        canonicalPath: '/',
        params: {},
        publicDataRevision: '1',
      },
      catalog: { revision: '1', products: [] },
    };

    const launch = await consumeWorkerPreviewLaunch(
      {
        merchantId: '20000000-0000-4000-8000-000000000001',
        actorUserId: '10000000-0000-4000-8000-000000000001',
        supabase: {
          auth: {
            getUser: async () => ({
              data: { user: { id: '10000000-0000-4000-8000-000000000001' } },
              error: null,
            }),
          },
          rpc: async () => ({ data: true, error: null }),
        } as never,
      },
      {
        buildId: '40000000-0000-4000-8000-000000000099',
        buildDigest: 'f'.repeat(64),
        manifest,
        routeId: '/',
        ref,
        release,
      },
      vault,
      {
        merchantSlug: 'orbit-gadgets',
        anonClient,
        bootstrap: async () => bootstrap,
        fetchCatalogImage: async (url) =>
          url === externalImageUrl
            ? { bytes: fakeWebpBytes, mime: 'image/webp' }
            : null,
      }
    );

    const docRes = await delivery(new Request(launch.src));
    expect(docRes.status).toBe(200);
    expect(docRes.headers.get('content-security-policy')).toContain(
      `img-src ${executionOrigin}`
    );
    const html = await docRes.text();
    expect(html).not.toContain('https://project.supabase.co');

    const imgMatch =
      /<img id="prod-img" src="(https:\/\/output\.baci-runtime\.test\/resource\/[a-f0-9]{64}\/assets\/catimg-[a-f0-9]{24})"/.exec(
        html
      );
    expect(imgMatch?.[1]).toBeTruthy();

    const imgRes = await delivery(new Request(imgMatch?.[1] ?? ''));
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get('content-type')).toBe('image/webp');
    expect(Buffer.from(await imgRes.arrayBuffer())).toEqual(fakeWebpBytes);
  });

  it('prioritizes rendered SSR images before the 24-image cap and rewrites overflow catalog images to a CSP-safe vault fallback', async () => {
    const { retainWorkerPreviewCatalogImages } = await import(
      './worker-preview-catalog-images'
    );
    const executionOrigin = 'https://output.baci-runtime.test';
    const vault = createPreviewVault({
      origin: executionOrigin,
      now: Date.now,
      isActive: async () => true,
    });
    const ref = vault.create({
      ownerId: '10000000-0000-4000-8000-000000000001',
      merchantId: '20000000-0000-4000-8000-000000000001',
      bindingId: '30000000-0000-4000-8000-000000000099',
      buildDigest: 'e'.repeat(64),
      files: [
        {
          path: 'app.js',
          mime: 'text/javascript',
          bytes: Buffer.from('console.log(1)'),
          digest: digestBytes(Buffer.from('console.log(1)')),
        },
      ],
    });
    const products = Array.from({ length: 25 }, (_, i) => ({
      id: `p-${i + 1}`,
      slug: `prod-${i + 1}`,
      name: `Product ${i + 1}`,
      price: 1000,
      priceNgn: 1000,
      currency: 'NGN',
      available: true,
      inStock: true,
      imageUrl: `https://cdn.example.com/upload/c_fill,w_400/img-${i + 1}.webp`,
      image: {
        assetId: `catalog-product-p-${i + 1}`,
        alt: `Product ${i + 1}`,
      },
      variants: [],
    }));
    const rendered25th =
      'https://cdn.example.com/upload/c_fill,w_400/img-25.webp';
    const srcsetMarkup = products
      .slice(0, 23)
      .map(
        (p, idx) =>
          `<img data-src="https://cdn.example.com/lazy-${idx + 1}.webp" data-srcset="https://cdn.example.com/lazy-set-${idx + 1}.webp 1x" srcset="${p.imageUrl} 1x" src="${p.imageUrl}" alt="" />`
      )
      .join('');
    const fetchedUrls: string[] = [];
    const assetEntries: Record<string, string> = {};
    let retainedHtml = '';
    await vault.consumePrerender(
      '10000000-0000-4000-8000-000000000001',
      ref,
      async (_resources, registerAsset) => {
        retainedHtml = await retainWorkerPreviewCatalogImages({
          html: `<div id="root"><img id="hero-25" srcset="${rendered25th} 1x" src="${rendered25th}" alt="P25" />${srcsetMarkup}</div><script id="__BACI_STOREFRONT_STATE__" type="application/json">{"products":[{"id":"p-25","imageUrl":"${rendered25th}"}],"productDetail":null}</script>`,
          previewCatalog: {
            revision: '1',
            products,
            facets: { brands: [], conditions: [], totalMatches: 25 },
          },
          assetEntries,
          declaredAssetIds: new Set(),
          registerAsset,
          fetchCatalogImage: async (url) => {
            fetchedUrls.push(url);
            return { bytes: Buffer.from(`bytes:${url}`), mime: 'image/webp' };
          },
        });
        return retainedHtml;
      }
    );
    expect(fetchedUrls).toEqual([
      rendered25th,
      ...Array.from(
        { length: 23 },
        (_, idx) =>
          `https://cdn.example.com/upload/c_fill,w_400/img-${idx + 1}.webp`
      ),
    ]);
    expect(retainedHtml).not.toContain('https://cdn.example.com/upload/');
    expect(
      [products[24], ...products.slice(0, 23)].every((p) =>
        /^https:\/\/output\.baci-runtime\.test\/resource\/[a-f0-9]{64}\/assets\/catimg-[a-f0-9]{24}$/.test(
          p?.imageUrl ?? ''
        )
      )
    ).toBe(true);
    // The 24th snapshot item was pushed into overflow by prioritizing the 25th rendered item and receives CSP-safe fallback
    expect(products[23]?.imageUrl).toMatch(
      /^https:\/\/output\.baci-runtime\.test\/resource\/[a-f0-9]{64}\/assets\/catimg-fallback$/
    );
    expect(
      products.every((p) => p.imageUrl.startsWith(`${executionOrigin}/`))
    ).toBe(true);
  });
});
