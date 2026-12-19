import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';

const root = fileURLToPath(new URL('.', import.meta.url));
const prefix = 'https://ogabassey.com/smartphones/compare/';
const slug = 'iphone-14-vs-iphone-15';
const url = prefix + slug;
const indexKey = 'v1/index/smartphones';
const bot = { 'user-agent': 'Googlebot/2.1' };
function fixture(t) {
  const state = {
    indexes: 0,
    pages: 0,
    revision: '1',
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
      ].map((f) => ({ type: 'ESModule', path: root + f })),
    ],
    outboundService(req) {
      const { bad } = state;
      if (
        req.url ===
        'https://ogabassey.com/api/storefront/comparison-index?category=smartphones'
      ) {
        state.indexes++;
        assert.equal(req.headers.get('cookie'), null);
        if (bad === 'outage') return new Response(null, { status: 503 });
        return Response.json({
          version: 1,
          category: 'smartphones',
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

test('a complete shared index rejects long-tail pairs without per-pair fetches or objects', async (t) => {
  const { get, state, bucket } = fixture(t);
  for (let i = 0; i < 10; i++) {
    const r = await get(`${prefix}a-vs-z${i}`, bot);
    assert.equal(r.status, 404);
    assert.match(r.headers.get('x-robots-tag'), /noindex/);
  }
  assert.equal(state.pages, 0);
  assert.equal(state.indexes, 1);
  assert.deepEqual(
    (await (await bucket()).list()).objects.map((o) => o.key),
    [indexKey]
  );
});

test('canonical pages share public HTML within each metadata class until revision change, expiry or withdrawal', async (t) => {
  const { get, state, bucket } = fixture(t);
  const first = await get(url, { 'x-debug': 'untrusted' });
  assert.equal(state.forwarded, null);
  const hit = await get();
  assert.equal(hit.source, 'HIT');
  assert.equal(hit.html, first.html);
  assert.equal(hit.headers.get('x-content-type-options'), 'nosniff');
  assert.match(hit.headers.get('cache-control'), /no-store/);
  assert.equal((await get(url, bot)).source, 'MISS');
  assert.equal((await get(url, bot)).source, 'HIT');
  assert.equal(state.pages, 2);
  const r2 = await bucket();
  state.revision = '2';
  await r2.delete(indexKey);
  assert.match((await get()).html, /price 3/);
  const object = (await r2.list()).objects.find((o) =>
    o.key.includes('/streaming/')
  );
  const saved = await r2.get(object.key);
  await r2.put(object.key, await saved.arrayBuffer(), {
    customMetadata: { ...saved.customMetadata, expires: '1' },
  });
  assert.match((await get()).html, /price 4/);
  state.routes = ['other-vs-pair'];
  await r2.delete(indexKey);
  assert.equal((await get()).status, 404);
  assert.equal(state.pages, 4);
});

test('private and non-document requests, reversed aliases and escaped keys go directly to Next', async (t) => {
  const { get, state } = fixture(t);
  for (const headers of [
    { cookie: 'session=test' },
    { rsc: '1' },
    { 'next-router-prefetch': '1' },
    { authorization: 'Bearer test' },
    { accept: 'text/x-component' },
    { 'sec-purpose': 'prefetch' },
  ]) {
    assert.equal((await get(url, { ...bot, ...headers })).source, null);
  }
  for (const path of [
    `${url}?preview=1`,
    `${prefix}iphone-15-vs-iphone-14`,
    `${prefix}~abcd-vs-z`,
  ])
    await get(path);
  assert.equal(state.indexes, 0);
  assert.equal(state.pages, 9);
});

test('outage, incomplete or old index cannot reject a pair', async (t) => {
  const { get, state } = fixture(t);
  for (const bad of ['outage', 'stale', 'empty', 'invalid']) {
    state.bad = bad;
    if (bad === 'empty') state.routes = [];
    if (bad === 'invalid') state.routes = [null];
    assert.equal((await get(`${prefix}a-vs-b`)).status, 200);
  }
  assert.equal(state.pages, 4);
  assert.equal(state.indexes, 4);
});

test('never save nonpublic, incorrect, expired or failed HTML', async (t) => {
  const { get, state } = fixture(t);
  for (const bad of [
    'cookie',
    'private',
    'vary',
    'canonical',
    'noindex',
    'error',
    'shell',
    'partial',
    'status',
    'aged',
  ]) {
    state.bad = bad;
    const before = state.pages;
    await get();
    await get();
    assert.equal(state.pages, before + 2, bad);
  }
});

test('an unmarked private crawler response stays private', async (t) => {
  const { state, get } = fixture(t);
  state.bad = 'unmarked';
  await get(url, bot);
  await get(url, bot);
  assert.equal(state.pages, 2);
});

test('approved legacy content retains noindex, follow on a saved page', async (t) => {
  const { state, get } = fixture(t);
  state.bad = 'legacy';
  await get();
  const hit = await get();
  assert.equal(hit.source, 'HIT');
  assert.match(hit.html, /noindex, follow/);
  assert.equal(state.pages, 1);
});
