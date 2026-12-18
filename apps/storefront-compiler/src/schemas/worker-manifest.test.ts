import { describe, expect, it } from 'vitest';
import { createOgabasseyStorefrontManifest } from '../benchmark/ogabassey-catalog-fixture';
import { parseWorkerStorefrontManifest } from './worker-manifest';

describe('worker-manifest schema', () => {
  it('parses valid full-code and composable manifests', () => {
    const fullCode = createOgabasseyStorefrontManifest();
    expect(parseWorkerStorefrontManifest(fullCode).merchantSlug).toBe(
      'ogabassey'
    );

    const composable = createOgabasseyStorefrontManifest();
    composable.mode = 'composable';
    composable.routes = [
      { path: '/', view: 'home' },
      { path: '/collections/[handle]', view: 'collection' },
      { path: '/products/[handle]', view: 'product' },
      { path: '/pages/warranty', view: 'editorial' },
    ];
    expect(parseWorkerStorefrontManifest(composable).mode).toBe('composable');
  });

  it('rejects path traversal, __baci_ prefix, case-insensitive collisions, missing entry, reserved /_baci routes, and mismatched usebaci hostOrigin', () => {
    const traversal = createOgabasseyStorefrontManifest();
    traversal.files.push({ path: '../escape.ts', content: 'export {};' });
    expect(() => parseWorkerStorefrontManifest(traversal)).toThrow();

    const reservedFile = createOgabasseyStorefrontManifest();
    reservedFile.files.push({
      path: '__baci_hack.ts',
      content: 'export {};',
    });
    expect(() => parseWorkerStorefrontManifest(reservedFile)).toThrow();

    const collision = createOgabasseyStorefrontManifest();
    collision.files.push(
      { path: 'src/Card.tsx', content: 'export const a = 1;' },
      { path: 'src/card.tsx', content: 'export const b = 2;' }
    );
    expect(() => parseWorkerStorefrontManifest(collision)).toThrow(
      /collision/i
    );

    const reservedRoute = createOgabasseyStorefrontManifest();
    reservedRoute.routes.push({ path: '/_baci/custom', view: 'editorial' });
    expect(() => parseWorkerStorefrontManifest(reservedRoute)).toThrow(/_baci/);

    const reservedAsset = createOgabasseyStorefrontManifest();
    reservedAsset.assets.push({
      assetId: 'catalog-product-spoof',
      alt: 'Spoof',
    });
    expect(() => parseWorkerStorefrontManifest(reservedAsset)).toThrow(
      /catalog-product-/
    );

    const fullCodeOnUsebaci = createOgabasseyStorefrontManifest();
    fullCodeOnUsebaci.hostOrigin = 'https://ogabassey.usebaci.com';
    expect(() => parseWorkerStorefrontManifest(fullCodeOnUsebaci)).toThrow(
      /mybaci\.store or an isolated/
    );

    const fullCodeOnSharedCustomDomain = createOgabasseyStorefrontManifest();
    fullCodeOnSharedCustomDomain.hostOrigin = 'https://shop.ogabassey.com';
    expect(() =>
      parseWorkerStorefrontManifest(fullCodeOnSharedCustomDomain)
    ).toThrow(/mybaci\.store or an isolated/);

    const fullCodeIsolatedHost = createOgabasseyStorefrontManifest();
    fullCodeIsolatedHost.hostOrigin = 'https://ogabassey.mybaci.store';
    expect(parseWorkerStorefrontManifest(fullCodeIsolatedHost).hostOrigin).toBe(
      'https://ogabassey.mybaci.store'
    );

    const wrongTenantHost = createOgabasseyStorefrontManifest();
    wrongTenantHost.mode = 'composable';
    wrongTenantHost.routes = [{ path: '/', view: 'home' }];
    wrongTenantHost.hostOrigin = 'https://other-store.usebaci.com';
    expect(() => parseWorkerStorefrontManifest(wrongTenantHost)).toThrow(
      /must match merchantSlug/
    );

    const wrongMybaciHost = createOgabasseyStorefrontManifest();
    wrongMybaciHost.hostOrigin = 'https://other-store.mybaci.store';
    expect(() => parseWorkerStorefrontManifest(wrongMybaciHost)).toThrow(
      /mybaci\.store/
    );

    const unsupportedMultiCollection = createOgabasseyStorefrontManifest();
    unsupportedMultiCollection.routes.push({
      path: '/collections/:locale/:brand',
      view: 'collection',
    });
    expect(() =>
      parseWorkerStorefrontManifest(unsupportedMultiCollection)
    ).toThrow(/recognized collection\/category or filter/i);

    const validMultiCollection = createOgabasseyStorefrontManifest();
    validMultiCollection.routes.push({
      path: '/collections/:category/:brand',
      view: 'collection',
    });
    expect(
      parseWorkerStorefrontManifest(validMultiCollection).routes.some(
        (r) => r.path === '/collections/:category/:brand'
      )
    ).toBe(true);

    for (const badSlashPath of [
      '//',
      '/products//iphone',
      '/products/[handle]/',
    ]) {
      const badSlashManifest = createOgabasseyStorefrontManifest();
      badSlashManifest.routes.push({ path: badSlashPath, view: 'editorial' });
      expect(() => parseWorkerStorefrontManifest(badSlashManifest)).toThrow(
        /repeated or trailing slashes/i
      );
    }

    for (const dtsEntry of ['src/app.d.ts', 'src/App.D.TS']) {
      const dtsManifest = createOgabasseyStorefrontManifest();
      dtsManifest.entry = dtsEntry;
      dtsManifest.files.push({
        path: dtsEntry,
        content: 'declare const App: () => null; export default App;',
      });
      expect(() => parseWorkerStorefrontManifest(dtsManifest)).toThrow(
        /not a declaration file/i
      );
    }

    const fullBudget = createOgabasseyStorefrontManifest();
    while (fullBudget.files.length < 128) {
      fullBudget.files.push({
        path: `src/extra-${fullBudget.files.length}.ts`,
        content: 'export const x = 1;',
      });
    }
    expect(parseWorkerStorefrontManifest(fullBudget).files).toHaveLength(128);

    const overFiles = structuredClone(fullBudget);
    overFiles.files.push({ path: 'src/extra-129.ts', content: 'export {};' });
    expect(() => parseWorkerStorefrontManifest(overFiles)).toThrow();
  });
});
