import { describe, expect, it } from 'vitest';
import { createOgabasseyStorefrontManifest } from '../benchmark/ogabassey-catalog-fixture';
import {
  assertTrustedBridgeOverlaySource,
  buildBridgeEntryAdapterSource,
  buildDeclaredAssetsMap,
  MAX_BRIDGE_OVERLAY_BYTES,
} from './bridge-entry-overlay';
import { compileStorefrontWorker } from './compile-storefront';
import { remapReservedCatalogAssetId } from './remap-catalog-asset-id';

describe('bridge-entry-overlay', () => {
  it('validates entryOverlaySource strictly against the canonical bridge adapter template', async () => {
    const sampleRoutes = [
      { path: '/', view: 'home' },
      { path: '/products/:handle', view: 'product' },
      { path: '/pages/warranty.html', view: 'editorial' },
    ];
    const validOverlay = buildBridgeEntryAdapterSource(sampleRoutes);
    expect(() => assertTrustedBridgeOverlaySource(validOverlay)).not.toThrow();

    expect(() =>
      assertTrustedBridgeOverlaySource(
        `${validOverlay}\nconsole.log('injected');`
      )
    ).toThrow(/Untrusted entryOverlaySource/);
    // Pretty-printed multiline route JSON parses past the delimiter slice and is rejected by exact whole-body equivalence
    const prettyPrintedOverlay = validOverlay.replace(
      JSON.stringify(sampleRoutes),
      JSON.stringify(sampleRoutes, null, 2)
    );
    expect(() =>
      assertTrustedBridgeOverlaySource(prettyPrintedOverlay)
    ).toThrow(/Untrusted entryOverlaySource body rejected/);

    const manifest = createOgabasseyStorefrontManifest();
    await expect(
      compileStorefrontWorker(manifest, {
        entryOverlaySource: `import Entry from "./__baci_prebundled_app__.js"; export default Entry;`,
      })
    ).rejects.toThrow(/Untrusted entryOverlaySource/);

    // 128 routes with 240-char paths (max worker-manifest bounds) fit within MAX_BRIDGE_OVERLAY_BYTES and compile cleanly
    const maxRoutes = Array.from({ length: 128 }, (_, i) => {
      const prefix = `/collections/r${String(i).padStart(3, '0')}-`;
      const suffix = '/[handle]';
      const slug = 'a'.repeat(240 - prefix.length - suffix.length);
      return { path: `${prefix}${slug}${suffix}`, view: 'collection' as const };
    });
    const maxOverlay = buildBridgeEntryAdapterSource(maxRoutes);
    expect(Buffer.byteLength(maxOverlay, 'utf8')).toBeGreaterThan(32 * 1024);
    expect(Buffer.byteLength(maxOverlay, 'utf8')).toBeLessThanOrEqual(
      MAX_BRIDGE_OVERLAY_BYTES
    );
    expect(() => assertTrustedBridgeOverlaySource(maxOverlay)).not.toThrow();

    const maxRouteManifest = {
      ...manifest,
      routes: maxRoutes,
    };
    const maxCompiled = await compileStorefrontWorker(maxRouteManifest, {
      entryOverlaySource: maxOverlay,
    });
    expect(maxCompiled.buildDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it('allows remapped aliases and rejects reserved, arbitrary, and shadowing targets', () => {
    // Asset alias validation rejects self-aliases and aliases shadowing declared asset IDs
    const remapped = remapReservedCatalogAssetId(
      'catalog-product-hero',
      new Set()
    );
    expect(
      buildDeclaredAssetsMap(new Set([remapped]), {
        'catalog-product-hero': remapped,
      })
    ).toEqual({
      [remapped]: `/assets/${remapped}`,
      'catalog-product-hero': `/assets/${remapped}`,
    });
    expect(() =>
      buildDeclaredAssetsMap(new Set(['catalog-product-hero']), {
        'catalog-product-hero': 'catalog-product-hero',
      })
    ).toThrow(/Invalid assetIdAliases entry/);
    expect(() =>
      buildDeclaredAssetsMap(new Set(['catalog-product-other']), {
        'catalog-product-hero': 'catalog-product-other',
      })
    ).toThrow(/Invalid assetIdAliases entry/);
    expect(() =>
      buildDeclaredAssetsMap(new Set(['merchant-hero']), {
        'catalog-product-hero': 'merchant-hero',
      })
    ).toThrow(/Invalid assetIdAliases entry/);
    expect(() =>
      buildDeclaredAssetsMap(new Set(['catalog-product-hero', remapped]), {
        'catalog-product-hero': remapped,
      })
    ).toThrow(/Invalid assetIdAliases entry/);
  });
});
