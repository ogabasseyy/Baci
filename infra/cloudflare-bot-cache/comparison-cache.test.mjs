import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonFixture } from './comparison-fixture.mjs';

const prefix = 'https://ogabassey.com/smartphones/compare/';
const slug = 'iphone-14-vs-iphone-15';
const url = prefix + slug;
const indexKey = 'v1/index/smartphones';
const bot = { 'user-agent': 'Googlebot/2.1' };
const fixture = (t) => comparisonFixture(t, url, slug);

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
    [indexKey, 'v1/publication']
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

test('marked Next crawler HTML with no-cache stays separate and private downstream', async (t) => {
  const { state, get } = fixture(t);
  const control = 'private, no-cache, no-store, max-age=0, must-revalidate';
  state.blockingControl = control;
  for (const bad of ['unmarked', 'cookie', 'vary', 'aged']) {
    state.bad = bad;
    assert.equal((await get(url, bot)).source, null, bad);
  }
  state.bad = '';
  state.blockingControl = `${control}, no-transform`;
  assert.equal((await get(url, bot)).source, null);
  state.blockingControl = control;
  const first = await get(url, bot);
  assert.equal(first.source, 'MISS');
  const hit = await get(url, bot);
  assert.equal(hit.source, 'HIT');
  assert.equal(hit.html, first.html);
  for (const response of [first, hit]) {
    assert.match(response.headers.get('cache-control'), /private, no-store/);
    assert.equal(response.headers.has('x-baci-comparison-document'), false);
  }
  assert.equal((await get()).source, 'MISS');
  assert.equal(state.pages, 7);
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

const laptopUrl =
  'https://ogabassey.com/laptops/compare/macbook-air-vs-macbook-pro';

async function ageObject(bucket, key, ms) {
  const saved = await bucket.get(key);
  const data = await saved.json();
  await bucket.put(
    key,
    JSON.stringify({ ...data, generatedAt: Date.now() - ms })
  );
}

test('one published revision check covers other categories without sharing routes or extending the check', async (t) => {
  const { state, get, bucket } = fixture(t);
  const r2 = await bucket();
  await get();
  await ageObject(r2, indexKey, 130000);
  await ageObject(r2, 'v1/publication', 130000);
  state.routes = ['macbook-air-vs-macbook-pro'];
  await get(laptopUrl);
  assert.equal((await get()).source, 'HIT');
  assert.equal((await get(`${prefix}macbook-air-vs-macbook-pro`)).status, 404);
  assert.equal(state.indexes, 2);
  await ageObject(r2, 'v1/publication', 130000);
  state.bad = 'outage';
  assert.equal((await get(`${prefix}a-vs-b`)).status, 200);
  assert.equal(state.indexes, 3);
});

for (const field of ['build', 'revision']) {
  test(`a changed ${field} refreshes even a recently cached category and page`, async (t) => {
    const { state, get } = fixture(t);
    await get();
    state[field] = field === 'build' ? 'dpl_second1234567890' : '2';
    await get(laptopUrl);
    assert.equal((await get()).source, 'MISS');
    assert.equal(state.indexes, 3);
  });
}

test('without a deployment marker only the original category lifetime applies', async (t) => {
  const { state, get, bucket } = fixture(t);
  state.build = undefined;
  await get();
  await ageObject(await bucket(), indexKey, 130000);
  await get(laptopUrl);
  await get();
  assert.equal(state.indexes, 3);
});

test('three active categories need a single follow-up origin check with an unchanged publication', async (t) => {
  const { state, get, bucket } = fixture(t);
  const categories = ['smartphones', 'laptops', 'gaming-laptops'];
  const r2 = await bucket();
  const read = async () => {
    for (const category of categories) {
      const response = await get(
        `https://ogabassey.com/${category}/compare/a-vs-b`
      );
      assert.equal(response.status, 404);
    }
  };
  await read();
  assert.equal(state.indexes, 3);
  for (const category of categories)
    await ageObject(r2, `v1/index/${category}`, 130000);
  await ageObject(r2, 'v1/publication', 130000);
  await read();
  assert.equal(state.indexes, 4);
  await ageObject(r2, indexKey, 1800001);
  await get(`${prefix}a-vs-b`);
  assert.equal(state.indexes, 5);
  assert.equal(state.pages, 0);
});

test('two simultaneous nonmembers stay at the edge when their publication writes race', {
  timeout: 5000,
}, async (t) => {
  const { state, get } = fixture(t);
  const both = Promise.withResolvers();
  state.beforeIndex = () => {
    if (state.indexes === 2) both.resolve();
    return both.promise;
  };
  const results = await Promise.all([
    get(`${prefix}a-vs-b`),
    get(`${prefix}c-vs-d`),
  ]);
  assert.deepEqual(
    results.map((r) => r.source),
    ['REJECT', 'REJECT']
  );
  assert.equal(state.pages, 0);
});
