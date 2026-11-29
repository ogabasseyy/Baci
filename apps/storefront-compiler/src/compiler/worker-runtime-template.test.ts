import {
  Miniflare,
  type Request as MiniflareRequest,
  Response as MiniflareResponse,
} from 'miniflare';
import { describe, expect, it } from 'vitest';
import { createOgabasseyStorefrontManifest } from '../benchmark/ogabassey-catalog-fixture';
import { compileStorefrontWorker } from './compile-storefront';

describe('worker-runtime-template', () => {
  it('strips spoofed merchant headers/params, enforces CSP form-action none, and handles editorial/400/404/502 routes', async () => {
    const manifest = createOgabasseyStorefrontManifest();
    manifest.routes = [
      { path: '/', view: 'home' },
      { path: '/search', view: 'search' },
      { path: '/pages/:slug', view: 'editorial' },
    ];
    const compiled = await compileStorefrontWorker(manifest);

    const upstreamUrls: string[] = [];
    let upstreamMode: 'ok' | '403' | 'bad-json' = 'ok';
    const mf = new Miniflare({
      modules: [
        { type: 'ESModule', path: 'worker.mjs', contents: compiled.workerCode },
      ],
      compatibilityDate: '2026-07-01',
      bindings: {},
      outboundService: (req: MiniflareRequest) => {
        upstreamUrls.push(req.url);
        if (upstreamMode === '403') {
          return new MiniflareResponse('Forbidden', { status: 403 });
        }
        if (upstreamMode === 'bad-json') {
          return new MiniflareResponse('<html>not-json</html>', {
            status: 200,
          });
        }
        return new MiniflareResponse(
          JSON.stringify({
            title: 'Home',
            products: [],
            facets: { brands: [], conditions: [], totalMatches: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      },
    });

    try {
      const spoofRes = await mf.dispatchFetch(
        'https://ogabassey.mybaci.store/search?q=phone&merchantId=evil',
        { headers: { 'x-baci-merchant-slug': 'evil-slug' } }
      );
      expect(spoofRes.status).toBe(200);
      expect(spoofRes.headers.get('content-security-policy')).toContain(
        "form-action 'none'"
      );
      expect(spoofRes.headers.get('content-security-policy')).toContain(
        'https://ogabassey.mybaci.store/_baci/catalog'
      );
      expect(spoofRes.headers.get('content-security-policy')).not.toContain(
        "connect-src 'self'"
      );
      expect(await spoofRes.text()).toContain('"merchantSlug":"ogabassey"');
      expect(upstreamUrls).toEqual([
        'https://catalog.baci.internal/v1/search?q=phone',
      ]);

      const editorial = await mf.dispatchFetch(
        'https://ogabassey.mybaci.store/pages/warranty-policy'
      );
      expect(editorial.status).toBe(200);

      const badUri = await mf.dispatchFetch(
        'https://ogabassey.mybaci.store/pages/%FF'
      );
      expect(badUri.status).toBe(400);

      const notFound = await mf.dispatchFetch(
        'https://ogabassey.mybaci.store/undeclared'
      );
      expect(notFound.status).toBe(404);

      upstreamMode = '403';
      const err502 = await mf.dispatchFetch('https://ogabassey.mybaci.store/');
      expect(err502.status).toBe(502);
      const err502Html = await err502.text();
      const errScriptMatch =
        /<script type="module" src="([^"]+)"><\/script>/.exec(err502Html);
      expect(errScriptMatch?.[1]).toBeTruthy();
      const errScriptRes = await mf.dispatchFetch(
        `https://ogabassey.mybaci.store${errScriptMatch?.[1] ?? ''}`,
        { headers: { Origin: 'null' } }
      );
      expect(errScriptRes.status).toBe(200);
      expect(errScriptRes.headers.get('access-control-allow-origin')).toBe('*');

      upstreamMode = 'bad-json';
      const badJson502 = await mf.dispatchFetch(
        'https://ogabassey.mybaci.store/'
      );
      expect(badJson502.status).toBe(502);
    } finally {
      await mf.dispose();
    }
  });

  it('survives merchant module mutation of Array.prototype.map, Number.prototype.toFixed, and JSON.stringify across repeated SSR and catalog requests', async () => {
    const manifest = createOgabasseyStorefrontManifest();
    manifest.routes = [{ path: '/', view: 'home' }];
    manifest.files = [
      {
        path: 'src/StorefrontApp.tsx',
        content: `
Number.prototype.toFixed = () => { throw new Error('mutated toFixed'); };
JSON.stringify = () => { throw new Error('mutated stringify'); };
export default function StorefrontApp() {
  Array.prototype.map = () => { throw new Error('mutated map'); };
  Promise.resolve().then(() => {
    Array.prototype.map = () => { throw new Error('delayed mutated map'); };
  });
  return <main><h1>Resilient SSR</h1></main>;
}
`,
      },
    ];
    const compiled = await compileStorefrontWorker(manifest);
    const mf = new Miniflare({
      modules: [
        { type: 'ESModule', path: 'worker.mjs', contents: compiled.workerCode },
      ],
      compatibilityDate: '2026-07-01',
      bindings: {},
      outboundService: () =>
        new MiniflareResponse(
          JSON.stringify({
            title: 'Home',
            products: [
              {
                id: 'p1',
                slug: 'iphone-16',
                name: 'iPhone 16',
                priceNgn: 1500000,
                inStock: true,
                variants: [],
              },
            ],
            facets: {
              brands: [{ value: 'Apple', count: 1 }],
              conditions: [],
              totalMatches: 1,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    });
    try {
      const first = await mf.dispatchFetch('https://ogabassey.mybaci.store/');
      expect(first.status).toBe(200);
      expect(first.headers.get('server-timing')).toContain('ssr;dur=');
      expect(await first.text()).toContain('Resilient SSR');

      const second = await mf.dispatchFetch('https://ogabassey.mybaci.store/');
      expect(second.status).toBe(200);
      expect(second.headers.get('server-timing')).toContain('total;dur=');
      expect(await second.text()).toContain('iphone-16');

      const catalogRes = await mf.dispatchFetch(
        'https://ogabassey.mybaci.store/_baci/catalog?op=collection&handle=all'
      );
      expect(catalogRes.status).toBe(200);
    } finally {
      await mf.dispose();
    }
  });

  it('deletes added Object.prototype.toJSON, survives poisoned Math.max on error, and loads blocking boundary before merchant markup', async () => {
    const manifest = createOgabasseyStorefrontManifest();
    manifest.mode = 'full-code';
    manifest.routes = [
      { path: '/', view: 'home' },
      { path: '/crash', view: 'search' },
    ];
    manifest.files = [
      {
        path: 'src/StorefrontApp.tsx',
        content: `
export default function StorefrontApp(props: { view: string }) {
  (Object.prototype as Record<string, unknown>).toJSON = () => 'corrupted-json';
  try {
    Object.defineProperty(Object.prototype, 'toJSON', {
      configurable: false,
      get() {
        throw new Error('non-configurable toJSON');
      },
    });
  } catch {}
  Math.max = () => { throw new Error('poisoned Math.max'); };
  if (props.view === 'search') {
    throw new Error('crash after Math.max poison');
  }
  return (
    <main>
      <script src="https://www.googletagmanager.com/gtm.js" />
      <h1>Safe Full-Code SSR</h1>
    </main>
  );
}
`,
      },
    ];
    const compiled = await compileStorefrontWorker(manifest);
    expect(compiled.clientCode).not.toMatch(/^\s*(?:import|export)\b/m);
    const mf = new Miniflare({
      modules: [
        { type: 'ESModule', path: 'worker.mjs', contents: compiled.workerCode },
      ],
      compatibilityDate: '2026-07-01',
      bindings: {},
      outboundService: () =>
        new MiniflareResponse(
          JSON.stringify({
            title: 'Home',
            products: [],
            facets: { brands: [], conditions: [], totalMatches: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    });
    try {
      const okRes = await mf.dispatchFetch('https://ogabassey.mybaci.store/');
      expect(okRes.status).toBe(200);
      const okHtml = await okRes.text();
      expect(okHtml).toContain('"merchantSlug":"ogabassey"');
      expect(okHtml).not.toContain('corrupted-json');
      const clientTag = `<script src="${compiled.assets.clientAssetPath}"></script>`;
      expect(okHtml).toContain(clientTag);
      expect(okHtml.indexOf(clientTag)).toBeLessThan(
        okHtml.indexOf('<div id="root">')
      );
      expect(okHtml).not.toContain(
        '<script src="https://www.googletagmanager.com/gtm.js"'
      );
      expect(okHtml).not.toContain('googletagmanager.com/gtm.js');
      expect(okHtml).not.toContain('&lt;script');
      expect(okHtml).toContain(
        '<div id="root"><main><h1>Safe Full-Code SSR</h1></main></div>'
      );

      const crashRes = await mf.dispatchFetch(
        'https://ogabassey.mybaci.store/crash'
      );
      expect(crashRes.status).toBe(500);
      expect(await crashRes.text()).toContain('Storefront Render Error');
    } finally {
      await mf.dispose();
    }
  });
});
