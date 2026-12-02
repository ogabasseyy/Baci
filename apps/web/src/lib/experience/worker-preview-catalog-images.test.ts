// @vitest-environment node
import { EventEmitter } from 'node:events';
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
import {
  createPublicPinnedLookup,
  fetchSafePublicCatalogImage,
  isAllowedPublicCatalogImageUrl,
  isPublicGlobalIp,
  replaceCompleteUrlTokens,
} from './worker-preview-catalog-images';
import { consumeWorkerPreviewLaunch } from './worker-preview-launch';

describe('worker-preview CSP-compatible catalog image delivery', () => {
  it('retains external catalog imageUrls into PreviewVault resources under executionOrigin and blocks SSRF targets', async () => {
    expect(isPublicGlobalIp('8.8.8.8')).toBe(true);
    expect(isPublicGlobalIp('127.0.0.1')).toBe(false);
    expect(isPublicGlobalIp('169.254.169.254')).toBe(false);
    expect(isPublicGlobalIp('10.0.0.1')).toBe(false);
    expect(isPublicGlobalIp('::ffff:127.0.0.1')).toBe(false);
    expect(
      isAllowedPublicCatalogImageUrl('http://cdn.usebaci.com/a.png')
    ).toBeNull();
    expect(
      isAllowedPublicCatalogImageUrl('https://localhost/a.png')
    ).toBeNull();
    expect(
      isAllowedPublicCatalogImageUrl('https://127.0.0.1/a.png')
    ).toBeNull();
    expect(
      isAllowedPublicCatalogImageUrl('https://cdn.usebaci.com/products/p1.webp')
    ).not.toBeNull();

    // Node 24 lookup({ all: true }) contract returns LookupAddress[] while { all: false } returns (address, family)
    const pinnedLookup = createPublicPinnedLookup((_host, cb) =>
      cb(null, [{ address: '93.184.216.34', family: 4 }])
    );
    await new Promise<void>((resolve, reject) => {
      pinnedLookup('cdn.usebaci.com', { all: true }, (err, res) => {
        try {
          expect(err).toBeNull();
          expect(res).toEqual([{ address: '93.184.216.34', family: 4 }]);
          resolve();
        } catch (e) {
          reject(e);
        }
      });
    });
    await new Promise<void>((resolve, reject) => {
      pinnedLookup('cdn.usebaci.com', { all: false }, (err, addr, fam) => {
        try {
          expect(err).toBeNull();
          expect(addr).toBe('93.184.216.34');
          expect(fam).toBe(4);
          resolve();
        } catch (e) {
          reject(e);
        }
      });
    });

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

    // Enforces hard wall-clock deadline even when response trickles chunks faster than socket idle timeout
    let reqDestroyed = false;
    let resDestroyed = false;
    const trickleStart = Date.now();
    const trickleResult = await fetchSafePublicCatalogImage(
      'https://cdn.usebaci.com/slow-trickle.webp',
      80,
      {
        requestFn: ((_opts: unknown, onRes: (r: unknown) => void) => {
          const reqEmitter = Object.assign(new EventEmitter(), {
            end() {
              const resEmitter = Object.assign(new EventEmitter(), {
                statusCode: 200,
                headers: { 'content-type': 'image/webp' },
                resume: () => undefined,
                destroy() {
                  resDestroyed = true;
                  clearInterval(interval);
                },
              });
              const interval = setInterval(() => {
                resEmitter.emit('data', Buffer.from('a'));
              }, 20);
              onRes(resEmitter);
            },
            destroy() {
              reqDestroyed = true;
            },
          });
          return reqEmitter;
        }) as never,
      }
    );
    expect(trickleResult).toBeNull();
    expect(Date.now() - trickleStart).toBeLessThan(1000);
    expect(reqDestroyed).toBe(true);
    expect(resDestroyed).toBe(true);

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

    // Deliver index.html through createProductionPreviewDelivery and verify zero external img-src URLs remain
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

    // Deliver the retained catalog image resource through createProductionPreviewDelivery
    const imgRes = await delivery(new Request(imgMatch?.[1] ?? ''));
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get('content-type')).toBe('image/webp');
    expect(Buffer.from(await imgRes.arrayBuffer())).toEqual(fakeWebpBytes);
  });
});
