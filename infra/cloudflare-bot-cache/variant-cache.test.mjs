import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';

const root = fileURLToPath(new URL('.', import.meta.url));
const base = 'https://ogabassey.com/smartphones/iphone-14-pro';
const a = '0045a8d6-db48-4b9e-b3b9-e0c230a0602a';
const b = '00dd163d-34b5-4541-abf9-157c4a9225a8';
const url = (id) => `${base}?variantId=${id}`;
const robot = { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' };

function fixture(t, productUrl = base) {
  const variantUrl = (id) => `${productUrl}?variantId=${id}`;
  const state = { calls: [], price: 100, bad: '' };
  const mf = new Miniflare({
    compatibilityDate: '2026-07-22',
    modulesRoot: root,
    modules: [
      {
        type: 'ESModule',
        path: `${root}fixture.mjs`,
        contents: `
        import worker from './worker.mjs';
        export default { async fetch(request,env,ctx) {
          if (new URL(request.url).pathname === '/test-purge') {
            await caches.default.delete('https://ogabassey.com/.baci-variant/v1/iphone-14-pro');
            return new Response('purged');
          }
          if (new URL(request.url).pathname === '/test-advance') {
            const now=Date.now;
            Date.now=()=>now()+301000;
            return new Response('advanced');
          }
          const pending=[];
          const response=await worker.fetch(request,env,{waitUntil(p){pending.push(p)}});
          await Promise.all(pending);
          return response;
        }};
      `,
      },
      ...[
        'worker.mjs',
        'comparison-cache.mjs',
        'comparison-publication.mjs',
        'constants/comparison-policy.mjs',
        'bot-cache-policy.mjs',
        'variant-cache.mjs',
        'variant-document.mjs',
        'variant-selection-key.mjs',
        'constants/feed-selection-policy.mjs',
      ].map((f) => ({ type: 'ESModule', path: root + f })),
    ],
    async outboundService(request) {
      state.calls.push(request.url);
      const id = new URL(request.url).searchParams.get('variantId');
      const { bad } = state;
      const headers = {
        'content-type':
          bad === 'rsc' ? 'text/x-component' : 'text/html; charset=utf-8',
        'cache-control': 'private, no-store',
        vary: 'rsc, next-url, accept-encoding',
      };
      if (bad === 'cookie') headers['set-cookie'] = 'session=private';
      if (bad === 'redirect') return Response.redirect(base, 308);
      if (bad === 'vary') headers.vary = 'Cookie';
      const group = {
        '@type': bad === 'missing-group' ? 'Thing' : 'ProductGroup',
        url: bad === 'wrong-product' ? `${productUrl}-max` : productUrl,
        hasVariant: [
          {
            '@type': 'Product',
            url:
              bad === 'foreign-url'
                ? variantUrl(id).replace('iphone-14-pro', 'other')
                : variantUrl(bad === 'wrong-sku' ? b : id),
            offers: {
              '@type': 'Offer',
              url: variantUrl(bad === 'wrong-offer' ? b : id),
              price: bad === 'missing-price' ? undefined : state.price,
            },
          },
        ],
      };
      const script = JSON.stringify(group);
      const html = `<html><head>
        ${bad === 'conflicting-canonical' ? `<link rel="canonical" href="${base}-max">` : ''}
        <link rel="canonical" href="${bad === 'canonical' ? `${productUrl}-max` : productUrl}">
        <meta content="noindex, follow" name="robots" data-baci-variant="${bad === 'mismatch' ? 'other' : id}">
        <script type="application/ld+json">${bad === 'invalid-json' ? script.slice(0, -1) : script}</script>
      </head><body><a href="${variantUrl(id)}">${id} price ${state.price}</a> ${bad === 'error' ? 'NEXT_REDIRECT;' : ''}</body></html>`;
      if (state.pause) await state.pause();
      return new Response(bad === 'partial' ? html.slice(0, -9) : html, {
        headers,
        status: bad === 'status' ? 500 : 200,
      });
    },
  });
  t.after(() => mf.dispose());
  const get = async (target, headers = {}) => {
    const result = await mf.dispatchFetch(target, {
      headers: { accept: 'text/html', ...headers },
      redirect: 'manual',
    });
    const body = await result.text();
    return { body, headers: result.headers, status: result.status };
  };
  return { state, get };
}

test('serves isolated variant HTML, and a product purge retires every variant and bot bucket', async (t) => {
  const { get, state } = fixture(t);
  for (const headers of [{}, robot])
    for (const id of [a, b]) {
      const first = await get(url(id), headers);
      const second = await get(url(id), headers);
      assert.equal(first.headers.get('x-baci-variant-cache'), 'MISS');
      assert.equal(second.body, first.body);
      assert.ok(second.body.includes(`${id} price 100`));
      assert.match(second.body, /noindex, follow/);
      assert.match(second.headers.get('cache-control'), /no-store/);
      assert.equal(second.headers.get('x-baci-variant-cache'), 'HIT');
    }
  assert.equal(state.calls.length, 4);
  state.price = 200;
  await get('https://ogabassey.com/test-purge');
  for (const headers of [{}, robot])
    for (const id of [a, b]) {
      assert.ok((await get(url(id), headers)).body.includes('price 200'));
    }
  assert.equal(state.calls.length, 8);
});

test('does not consume a warm entry on a private or ambiguous request', async (t) => {
  const { get, state } = fixture(t);
  await get(url(a));
  state.price = 300;
  for (const headers of [
    { cookie: 'session=buyer' },
    { authorization: 'Bearer test' },
    { rsc: '1' },
    { 'next-url': '/account' },
    { 'next-router-prefetch': '1' },
    { accept: 'text/x-component' },
    { range: 'bytes=0-10' },
    { 'x-supabase-auth-token': 'test' },
  ]) {
    assert.ok((await get(url(a), headers)).body.includes('price 300'));
  }
  for (const target of [
    `${url(a)}&offer_id=1`,
    `${url(a)}&variantId=${b}`,
    url('not-a-uuid'),
    url(a).replace('smartphones', 'account'),
    url(a).replace('ogabassey.com', 'unknown.com'),
  ]) {
    assert.equal(
      (await get(target)).headers.has('x-baci-variant-cache'),
      false
    );
  }
  for (const suffix of [
    '',
    '?__baci_metadata_cache_bucket=metadata-blocking',
  ]) {
    assert.equal(
      (
        await get(
          `https://ogabassey.com/.baci-variant/v1/iphone-14-pro${suffix}`
        )
      ).status,
      404
    );
  }
});

test('keeps validated feed selections distinct and bypasses ambiguous parameters', async (t) => {
  const { get, state } = fixture(t);
  const feed =
    url(a) +
    '&condition=used&color=Deep+Purple&color_hex=%235D4B5F&sim_type=Physical+%2B+eSIM&storage=256GB';
  for (const target of [url(a), feed, feed.replace('256GB', '512GB')]) {
    assert.equal(
      (await get(target, robot)).headers.get('x-baci-variant-cache'),
      'MISS'
    );
    assert.equal(
      (await get(target, robot)).headers.get('x-baci-variant-cache'),
      'HIT'
    );
  }
  assert.deepEqual(state.calls, [url(a), feed, feed.replace('256GB', '512GB')]);
  for (const suffix of [
    '&offer_id=x',
    '&color=Gold',
    '&utm_source=x',
    '&variant_id=x',
    '&condition=new',
    '&ram=',
    `&ram=${'x'.repeat(256)}`,
  ]) {
    assert.equal(
      (await get(feed + suffix, robot)).headers.has('x-baci-variant-cache'),
      false
    );
  }
  state.bad = 'mismatch';
  const other = feed.replace('256GB', '128GB');
  for (let i = 0; i < 2; i++)
    assert.notEqual(
      (await get(other, robot)).headers.get('x-baci-variant-cache'),
      'HIT'
    );
});

test('refuses redirects, streamed errors, mismatched selection, incomplete and private HTML', async (t) => {
  const { get, state } = fixture(t);
  for (const bad of [
    'status',
    'cookie',
    'rsc',
    'redirect',
    'mismatch',
    'canonical',
    'partial',
    'error',
    'vary',
    'missing-group',
    'wrong-sku',
    'wrong-product',
    'missing-price',
    'foreign-url',
    'wrong-offer',
    'invalid-json',
    'conflicting-canonical',
  ]) {
    state.bad = bad;
    const before = state.calls.length;
    await get(url(a));
    await get(url(a));
    assert.equal(state.calls.length, before + 2, bad);
  }
});

test('a purge during a slow render prevents the old price repopulating the cache', {
  timeout: 5000,
}, async (t) => {
  const { get, state } = fixture(t);
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  state.pause = () => {
    started.resolve();
    return resume.promise;
  };
  const slow = get(url(a));
  await started.promise;
  try {
    state.price = 250;
    await get('https://ogabassey.com/test-purge');
  } finally {
    resume.resolve();
  }
  assert.ok((await slow).body.includes('price 100'));
  assert.ok((await get(url(a))).body.includes('price 250'));
  assert.equal(state.calls.length, 2);
});

test('enforces a five-minute age limit even when the edge retains the cached response', async (t) => {
  const { get, state } = fixture(t);
  await get(url(a));
  state.price = 250;
  await get('https://ogabassey.com/test-advance');
  assert.ok((await get(url(a))).body.includes('price 250'));
  assert.equal(state.calls.length, 2);
});

test('supports wildcard crawler document requests without treating general API requests as HTML', async (t) => {
  const { get } = fixture(t);
  await get(url(a), robot);
  assert.equal(
    (await get(url(a), { ...robot, accept: '*/*' })).headers.get(
      'x-baci-variant-cache'
    ),
    'HIT'
  );
  assert.equal(
    (await get(url(a), { accept: '*/*' })).headers.has('x-baci-variant-cache'),
    false
  );
});

test('allows verified variant documents outside the shared bot category list without caching the plain path', async (t) => {
  const product = 'https://ogabassey.com/cameras/example-camera';
  const { get, state } = fixture(t, product);
  const variant = `${product}?variantId=${a}`;
  await get(variant, robot);
  assert.equal(
    (await get(variant, robot)).headers.get('x-baci-variant-cache'),
    'HIT'
  );
  await get(product, robot);
  assert.deepEqual(state.calls, [variant, product]);
});
