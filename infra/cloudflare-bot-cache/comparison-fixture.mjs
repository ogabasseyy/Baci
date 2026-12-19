import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';

const root = fileURLToPath(new URL('.', import.meta.url));
export function comparisonFixture(t, url, slug) {
  const state = {
    indexes: 0,
    pages: 0,
    revision: '1',
    build: 'dpl_abcdef1234567890',
    bad: '',
    routes: [slug],
  };
  const mf = new Miniflare({
    compatibilityDate: '2026-07-22',
    modulesRoot: root,
    r2Buckets: ['COMPARISONS'],
    modules: [
      {
        type: 'ESModule',
        path: `${root}fixture.mjs`,
        contents: `
 import worker from './worker.mjs';
 export default {async fetch(req,env){
 const pending=[];
 const result=await worker.fetch(req,env,{waitUntil(p){pending.push(p)}});
 await Promise.all(pending);
 return result;
 }};
 `,
      },
      ...[
        'worker.mjs',
        'variant-cache.mjs',
        'variant-document.mjs',
        'variant-selection-key.mjs',
        'constants/feed-selection-policy.mjs',
        'bot-cache-policy.mjs',
        'comparison-cache.mjs',
        'comparison-publication.mjs',
        'constants/comparison-policy.mjs',
      ].map((f) => ({ type: 'ESModule', path: root + f })),
    ],
    async outboundService(req) {
      const { bad } = state;
      const target = new URL(req.url);
      if (target.pathname === '/api/storefront/comparison-index') {
        assert.equal(target.origin, 'https://ogabassey.com');
        state.indexes++;
        await state.beforeIndex?.();
        assert.equal(req.headers.get('cookie'), null);
        if (bad === 'outage') return new Response(null, { status: 503 });
        return Response.json({
          version: 1,
          category: target.searchParams.get('category'),
          build: state.build,
          routes: state.routes,
          revision: state.revision,
          generatedAt: Date.now() - (bad === 'stale' ? 300000 : 0),
        });
      }
      state.pages++;
      state.forwarded = req.headers.get('x-debug');
      const headers = {
        'content-type': 'text/html; charset=utf-8',
        'cdn-cache-control': 'max-age=3600',
        'cache-control': 'public, max-age=0, must-revalidate',
        'x-content-type-options': 'nosniff',
      };
      if (req.headers.get('user-agent')?.includes('Googlebot')) {
        headers['cache-control'] =
          state.blockingControl ??
          'private, no-store, max-age=0, must-revalidate';
        headers['cdn-cache-control'] = 'private, no-store';
        if (bad !== 'unmarked')
          headers['x-baci-comparison-document'] = 'blocking-v1';
      }
      if (bad === 'cookie') headers['set-cookie'] = 'private=test';
      if (bad === 'private') headers['cache-control'] = 'private, no-store';
      if (bad === 'vary') headers.vary = 'Cookie';
      if (bad === 'aged') headers.age = '320';
      const html =
        '<html><head><link rel="canonical" href="' +
        url +
        (bad === 'canonical' ? '-other' : '') +
        '">' +
        (bad === 'noindex' ? '<meta name="robots" content="noindex">' : '') +
        (bad === 'legacy'
          ? '<meta name="robots" content="noindex, follow">'
          : '') +
        '</head><body>' +
        (bad === 'shell'
          ? ''
          : '<h1 data-cwv-lcp-copy="compare">Compare</h1>') +
        'price ' +
        state.pages +
        (bad === 'error' ? 'NEXT_REDIRECT;' : '') +
        '</body></html>';
      return new Response(bad === 'partial' ? html.slice(0, -9) : html, {
        headers,
        status: bad === 'status' ? 429 : 200,
      });
    },
  });
  t.after(() => mf.dispose());
  const get = async (target = url, headers = {}) => {
    const r = await mf.dispatchFetch(target, {
      headers: { accept: 'text/html', ...headers },
    });
    return {
      status: r.status,
      headers: r.headers,
      source: r.headers.get('x-baci-compare-cache'),
      html: await r.text(),
    };
  };
  return { state, get, bucket: () => mf.getR2Bucket('COMPARISONS') };
}
